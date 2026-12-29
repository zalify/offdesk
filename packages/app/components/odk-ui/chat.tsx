// What a conversation is made of: the person's bubbles, what arrives from others, what happened.
// The Agent's own words have no part here: they are text on the chat's ground.

import * as React from "react";
import { ArrowUp, ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";
import { START_TITLE } from "./composer";
import { UnstyledAction } from "./patterns";
import { CardFrame, CardPanel } from "./surfaces";

/** Beside the edge it belongs to, nothing said in a chat runs the full width of a wide pane. */
const CHAT_WIDTH = "max-w-[min(92%,600px)]";

/**
 * ODK ChatBubble — what the person wrote, on their side: grey, with the same corner all round.
 * `about` is what it answers, on a line of its own over it.
 */
export function ChatBubble({
  about,
  children,
  "data-testid": testId,
}: {
  about?: React.ReactNode;
  children?: React.ReactNode;
  "data-testid"?: string;
}) {
  return (
    <div
      data-slot="odk-chat-bubble"
      data-testid={testId}
      className="flex max-w-[min(82%,600px)] min-w-0 flex-col gap-1 rounded-2xl bg-frame px-3.5 py-2 text-body leading-[1.6] text-foreground"
    >
      {about ? <div className="text-sub text-muted-foreground">{about}</div> : null}
      {children}
    </div>
  );
}

const CHAT_NOTE_TONE = {
  default: "text-muted-foreground",
  info: "text-info-foreground",
  success: "text-success",
  attention: "text-amber-700 dark:text-amber-400",
} as const;
export type ChatNoteTone = keyof typeof CHAT_NOTE_TONE;

/** Longer than this, a note shows its beginning until it is opened. */
const CHAT_NOTE_FOLD_CHARS = 360;

/**
 * ODK ChatNote — what comes into a chat from somebody else than the two who talk there: another
 * Agent that asks or hands something over, a reminder, several notices at once. A tray that says
 * on its strip who or what it is, and what it says on the panel. `items` in place of `children`
 * are several of them on one panel.
 */
export function ChatNote({
  picture,
  icon,
  name,
  onOpenSender,
  openLabel,
  purpose,
  tone = "default",
  reference,
  length = 0,
  isZh,
  items,
  children,
  "data-testid": testId,
  "data-notice-kind": noticeKind,
}: {
  /** Who sent it, 20px. */
  picture?: React.ReactNode;
  /** What it is, where nobody sent it. */
  icon?: React.ReactNode;
  name: string;
  /** Opens the chat it came from; without it the name is plain text. */
  onOpenSender?: () => void;
  openLabel?: string;
  /** What it is for, in a word: 提问, 回复, 做完了. */
  purpose?: string;
  tone?: ChatNoteTone;
  /** The task it is about: ODK-12. */
  reference?: string;
  /** How many characters `children` holds; a long one is folded. */
  length?: number;
  isZh: boolean;
  items?: readonly React.ReactNode[];
  children?: React.ReactNode;
  "data-testid"?: string;
  "data-notice-kind"?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const folds = length > CHAT_NOTE_FOLD_CHARS;
  const who = (
    <>
      {picture ? (
        <span className="flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-lg">
          {picture}
        </span>
      ) : icon ? (
        <span className="flex shrink-0 text-muted-foreground [&_svg]:size-4">{icon}</span>
      ) : null}
      <span className="min-w-0 truncate font-semibold text-foreground">{name}</span>
    </>
  );
  return (
    <CardFrame
      data-testid={testId}
      data-notice-kind={noticeKind}
      className={cn("w-full min-w-0", CHAT_WIDTH)}
    >
      <div className="flex min-w-0 items-center gap-2 px-2.5 pt-1 pb-1.5 text-sub">
        {onOpenSender ? (
          <UnstyledAction
            title={openLabel}
            aria-label={openLabel}
            onClick={onOpenSender}
            className="-mx-1 -my-0.5 flex min-w-0 items-center gap-1.5 rounded-lg px-1 py-0.5 text-left hover:bg-accent pointer-coarse:-my-3 pointer-coarse:min-h-11"
          >
            {who}
            <ChevronRight size={13} aria-hidden="true" className="shrink-0 text-muted-foreground" />
          </UnstyledAction>
        ) : (
          <span className="flex min-w-0 items-center gap-1.5">{who}</span>
        )}
        {purpose ? <span className={cn("shrink-0", CHAT_NOTE_TONE[tone])}>{purpose}</span> : null}
        {reference ? (
          <span className="ml-auto shrink-0 text-tiny tabular-nums text-muted-foreground">
            {reference}
          </span>
        ) : null}
      </div>
      <CardPanel className="flex min-w-0 flex-col overflow-hidden p-0 text-body leading-[1.6] text-foreground">
        {items ? (
          items.map((item, i) => (
            <div key={i} className="min-w-0 border-b border-border px-3 py-2 last:border-b-0">
              {item}
            </div>
          ))
        ) : (
          <div className="min-w-0 px-3 py-2.5">
            <div
              className={cn(
                "min-w-0",
                folds && !open && "max-h-[8.6rem] overflow-hidden [mask-image:linear-gradient(black_65%,transparent)]",
              )}
            >
              {children}
            </div>
            {folds ? (
              <UnstyledAction
                aria-expanded={open}
                onClick={() => setOpen((v) => !v)}
                className="mt-1 text-sub font-medium text-foreground-secondary hover:text-foreground pointer-coarse:-mb-2.5 pointer-coarse:min-h-11"
              >
                {open ? (isZh ? "收起" : "Show less") : isZh ? "展开全文" : "Show all"}
              </UnstyledAction>
            ) : null}
          </div>
        )}
      </CardPanel>
    </CardFrame>
  );
}

/** One of several notices in a `ChatNote`: who or what, the task, and what it says under that. */
export function ChatNoteItem({
  from,
  reference,
  children,
}: {
  from?: string;
  reference?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col">
      {from || reference ? (
        <div className="flex min-w-0 items-center gap-2 text-sub text-muted-foreground">
          {from ? <span className="min-w-0 truncate">{from}</span> : null}
          {reference ? (
            <span className="ml-auto shrink-0 text-tiny tabular-nums">{reference}</span>
          ) : null}
        </div>
      ) : null}
      <div className="min-w-0 break-words">{children}</div>
    </div>
  );
}

/**
 * ODK ChatEventLine — something that happened and has no more to it: a task approved, the
 * dossier synced. One quiet line in the middle, like the time over a new stretch of talk.
 */
export function ChatEventLine({
  icon,
  time,
  timeTitle,
  children,
  ...props
}: {
  icon?: React.ReactNode;
  time?: string;
  timeTitle?: string;
  children: React.ReactNode;
  "data-testid"?: string;
  "data-notice-kind"?: string;
}) {
  return (
    <div
      data-slot="odk-chat-event-line"
      title={timeTitle}
      className="flex w-full min-w-0 items-center justify-center gap-1.5 text-tiny text-muted-foreground"
      {...props}
    >
      {icon ? <span className="flex shrink-0 [&_svg]:size-3.5">{icon}</span> : null}
      <span className="min-w-0 truncate">{children}</span>
      {time ? <span className="shrink-0 tabular-nums">· {time}</span> : null}
    </div>
  );
}

/** ODK ChatEventRow — a tool and what it was given, on a single line; only `detail` gives way. */
export function ChatEventRow({ label, detail }: { label?: string; detail?: string }) {
  return (
    <div
      data-slot="odk-chat-event-row"
      className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1.5 font-mono text-tiny text-muted-foreground last:border-b-0"
    >
      {label ? (
        <span className="max-w-[70%] shrink-0 truncate font-semibold text-foreground-secondary">
          {label}
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate" title={detail}>
        {detail}
      </span>
    </div>
  );
}

export interface ChatEventDisclosureProps {
  /** 15px icon in front of the line. */
  icon?: React.ReactNode;
  /** What happened, in a few words. */
  label: React.ReactNode;
  /** Secondary text after the label; it ends in an ellipsis when space runs out. */
  detail?: React.ReactNode;
  /** Tooltip of the whole line. */
  title?: string;
  open: boolean;
  onToggle: () => void;
  /** On a panel under the line while open. */
  children?: React.ReactNode;
  "data-testid"?: string;
}

/**
 * ODK ChatEventDisclosure — a quiet grey line in a conversation (tool calls, context compaction)
 * that opens its details on a tray below it. On touch screens the hit target is 44px tall and
 * reaches into the gaps around the line, so the line itself doesn't push the messages apart.
 */
export function ChatEventDisclosure({
  icon,
  label,
  detail,
  title,
  open,
  onToggle,
  children,
  "data-testid": testId,
}: ChatEventDisclosureProps) {
  return (
    <div className="flex min-w-0 flex-col items-start" data-testid={testId}>
      <UnstyledAction
        className="-mx-1.5 -my-1 flex min-h-7 min-w-0 max-w-[calc(100%+12px)] items-center gap-2 rounded-lg px-1.5 text-left text-sub text-muted-foreground transition-colors hover:text-foreground pointer-coarse:-my-3 pointer-coarse:min-h-11"
        aria-expanded={open}
        title={title}
        onClick={onToggle}
      >
        {icon ? <span className="inline-flex shrink-0">{icon}</span> : null}
        <span className="min-w-0 truncate">{label}</span>
        {detail ? <span className="min-w-0 flex-1 truncate opacity-80">{detail}</span> : null}
        <ChevronRight
          size={14}
          strokeWidth={1.8}
          aria-hidden="true"
          className={cn("shrink-0 transition-transform duration-150", open && "rotate-90")}
        />
      </UnstyledAction>
      {open ? (
        <CardFrame className="mt-2.5 w-full min-w-0 pointer-coarse:mt-5">
          <CardPanel className="min-w-0 overflow-hidden p-0">{children}</CardPanel>
        </CardFrame>
      ) : null}
    </div>
  );
}

/** ODK ChatOutputs — what a message made, together on one tray: a `ChatOutput` for each. */
export function ChatOutputs({ children }: { children: React.ReactNode }) {
  return (
    <CardFrame className={cn("mt-1.5 w-full", CHAT_WIDTH)}>
      <CardPanel className="flex min-w-0 flex-col overflow-hidden p-0">{children}</CardPanel>
    </CardFrame>
  );
}

export function ChatOutput({
  icon,
  title,
  meta,
  onOpen,
  "data-testid": testId,
}: {
  icon: React.ReactNode;
  title: string;
  /** What it is and when it changed. */
  meta: string;
  onOpen: () => void;
  "data-testid"?: string;
}) {
  return (
    <UnstyledAction
      data-testid={testId}
      title={title}
      onClick={onOpen}
      className="flex min-h-14 w-full min-w-0 items-center gap-3 border-b border-border px-3 py-2 text-left transition-colors last:border-b-0 hover:bg-accent/50 active:bg-accent"
    >
      <span className="flex shrink-0 text-foreground-secondary [&_svg]:size-[18px]">{icon}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-row font-medium text-foreground">{title}</span>
        <span className="truncate text-sub text-muted-foreground">{meta}</span>
      </span>
      <ChevronRight size={16} strokeWidth={1.8} className="shrink-0 text-muted-foreground" />
    </UnstyledAction>
  );
}

/**
 * ODK ChatStart — a chat nothing was said in yet: the question `ComposerStart` asks too, who it is
 * with, large, standing on the tray, and on the tray a few things to say (`ChatStartChoice`). It
 * takes the middle of the room there is; its scroller is a size container named `start`, and with
 * little room (a keyboard) the figure goes first.
 */
export function ChatStart({
  title,
  about,
  hint,
  figure,
  children,
  "data-testid": testId,
}: {
  title: string;
  /** What this one does, and where: 全栈主程 · Acme. */
  about?: string;
  /** On hover, the whole path. */
  hint?: string;
  /** An `AgentFigure`. */
  figure: React.ReactNode;
  children: React.ReactNode;
  "data-testid"?: string;
}) {
  return (
    <div
      data-slot="odk-chat-start"
      data-testid={testId}
      className="mx-auto flex w-full max-w-[340px] flex-1 flex-col items-center justify-center py-2"
    >
      <h2 className={cn("m-0 text-center", START_TITLE)}>{title}</h2>
      {about ? (
        <p title={hint} className="m-0 mt-1.5 max-w-full truncate text-sub text-muted-foreground">
          {about}
        </p>
      ) : null}
      <div
        aria-hidden="true"
        className="mt-5 h-[104px] w-[136px] shrink-0 [@container_start_(max-height:380px)]:hidden"
      >
        {figure}
      </div>
      <CardFrame className="w-full [@container_start_(max-height:380px)]:mt-4">
        <CardPanel className="flex flex-col overflow-hidden p-0">{children}</CardPanel>
      </CardFrame>
    </div>
  );
}

/** One thing to say in `ChatStart`: pressing it sends it, as the arrow at its end says. */
export function ChatStartChoice({
  icon,
  onChoose,
  children,
}: {
  icon: React.ReactNode;
  onChoose: () => void;
  children: React.ReactNode;
}) {
  return (
    <UnstyledAction
      onClick={onChoose}
      className="group flex min-h-10 w-full min-w-0 items-center gap-2.5 border-b border-border px-3 text-left text-body text-foreground transition-colors last:border-b-0 hover:bg-accent/50 active:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-12 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:stroke-[1.7] [&_svg]:text-muted-foreground"
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <ArrowUp aria-hidden="true" className="opacity-60 group-hover:opacity-100" />
    </UnstyledAction>
  );
}
