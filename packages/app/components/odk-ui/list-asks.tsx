"use client";

/** What waits for the person, over a list. The catalogue is in docs/STYLEGUIDE.md. */
import * as React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { useOdkUiStore } from "@/lib/odkUiStore";
import { Button } from "./controls";
import { usePageFrame } from "./layout";
import { NoticeBannerAction, UnstyledAction } from "./patterns";

/** A button's text on the desktop, in step with the rows around it. */
const SMALL = "text-[12.5px] sm:text-[12.5px]";

export interface AskChoice {
  /** Where the tap is recorded (`runTrackedAction`): the request and the answer. */
  key: string;
  label: string;
  onChoose: () => unknown;
  /** It can be taken back, and then given again. */
  repeats?: boolean;
}

/** The card around what waits: one `ListAsk` in full, then an `ListAskRow` for each of the others. */
export function ListAsks({
  testId,
  label,
  children,
}: {
  testId?: string;
  label: string;
  children: React.ReactNode;
}) {
  const touch = usePageFrame().density === "touch";
  return (
    <section
      aria-label={label}
      data-testid={testId}
      className={cn(
        "mb-3 shrink-0 divide-y divide-border overflow-hidden rounded-[14px] border border-border bg-card shadow-xs/5",
        touch ? "mx-4" : "mx-3",
      )}
    >
      {children}
    </section>
  );
}

/** One thing in full: who asks, what, the answers, and the asker on a coloured plate. */
export function ListAsk({
  testId,
  who,
  question,
  detail,
  choices = [],
  open,
  openToo = false,
  onOpen,
  failure,
  figure,
}: {
  testId?: string;
  /** 数据分析 问你 */
  who: string;
  question: string;
  /** What it is about word for word: a command. */
  detail?: string;
  /** Answers that can be given right here; the first is the main one. */
  choices?: readonly AskChoice[];
  /** The button in place of answers: 去回答. */
  open: string;
  /** Beside the answers too: it is something to look at first. */
  openToo?: boolean;
  onOpen: () => void;
  /** Said when an answer didn't go through; pressing it opens it. */
  failure?: string;
  /** An `AgentFigure`; it brings its plate. None when no Agent is behind it. */
  figure?: React.ReactNode;
}) {
  const touch = usePageFrame().density === "touch";
  const { locale } = useI18n();
  const states = useOdkUiStore((s) => s.actionStates);
  const running = choices.some((choice) => states[choice.key]?.status === "running");
  const failed = choices.some((choice) => states[choice.key]?.status === "failed");
  const size = touch ? "default" : "sm";
  return (
    <div data-testid={testId} className="flex gap-1 p-1">
      <div className="flex min-w-0 flex-1 flex-col items-start py-2 pr-1.5 pl-2.5">
        <UnstyledAction
          onClick={onOpen}
          className="flex w-full min-w-0 flex-col rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="w-full truncate text-xs text-muted-foreground">{who}</span>
          <span
            className={cn(
              "line-clamp-3 w-full font-semibold leading-snug text-balance text-foreground [overflow-wrap:anywhere]",
              touch ? "text-[15px]" : "text-[13px]",
            )}
          >
            {question}
          </span>
          {detail ? (
            <code className="mt-1 line-clamp-2 w-full rounded-md bg-muted px-1.5 py-1 font-mono text-xs [overflow-wrap:anywhere]">
              {detail}
            </code>
          ) : null}
        </UnstyledAction>
        <div className="mt-2.5 flex w-full flex-wrap gap-1.5">
          {choices.map((choice, index) => (
            <NoticeBannerAction
              key={choice.key}
              actionKey={choice.key}
              onAction={choice.onChoose}
              disableWhenDone={!choice.repeats}
              variant={index === 0 ? "primary" : "outline"}
              size={size}
              disabled={running}
              className={cn("max-w-full", !touch && SMALL)}
            >
              <span className="block truncate">{choice.label}</span>
            </NoticeBannerAction>
          ))}
          {choices.length === 0 || openToo ? (
            <Button
              variant={choices.length === 0 ? "primary" : "outline"}
              size={size}
              className={touch ? undefined : SMALL}
              onClick={onOpen}
            >
              {open}
            </Button>
          ) : null}
        </div>
        {failed ? (
          <UnstyledAction onClick={onOpen} className="mt-1.5 text-left text-xs text-danger">
            {failure ??
              (locale === "zh-CN" ? "没发出去，打开对话再答" : "Not sent. Open the chat to answer")}
          </UnstyledAction>
        ) : null}
      </div>
      {figure ? (
        <div aria-hidden="true" className={cn("flex shrink-0", touch ? "w-28" : "w-[88px]")}>
          {figure}
        </div>
      ) : null}
    </div>
  );
}

/** Another one, in a line. */
export function ListAskRow({
  testId,
  picture,
  title,
  meta,
  open,
  onOpen,
}: {
  testId?: string;
  /** A `ListAvatar` of size `sm`. */
  picture: React.ReactNode;
  title: string;
  meta: string;
  /** 看看 */
  open: string;
  onOpen: () => void;
}) {
  const touch = usePageFrame().density === "touch";
  return (
    <div data-testid={testId} className="flex items-center gap-2.5 py-2 pr-2 pl-3">
      {picture}
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          className={cn(
            "truncate font-medium text-foreground",
            touch ? "text-[15px]" : "text-[12.5px]",
          )}
        >
          {title}
        </span>
        <span className={cn("truncate text-muted-foreground", touch ? "text-[13px]" : "text-[11.5px]")}>
          {meta}
        </span>
      </span>
      <Button
        variant="outline"
        size={touch ? "default" : "sm"}
        className={touch ? undefined : SMALL}
        onClick={onOpen}
      >
        {open}
      </Button>
    </div>
  );
}

/** The last line of the card when there are many: shows the others, and folds them again. */
export function ListAsksMore({
  testId,
  count,
  open,
  onToggle,
}: {
  testId?: string;
  /** How many it shows or folds. */
  count: number;
  open: boolean;
  onToggle: () => void;
}) {
  const touch = usePageFrame().density === "touch";
  const isZh = useI18n().locale === "zh-CN";
  return (
    <UnstyledAction
      data-testid={testId}
      aria-expanded={open}
      onClick={onToggle}
      className={cn(
        "flex w-full items-center gap-1 pr-3 pl-3 text-left font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        touch ? "h-11 text-[13px]" : "h-9 text-[11.5px]",
      )}
    >
      <span>{open ? (isZh ? "收起" : "Show less") : isZh ? `还有 ${count} 个` : `${count} more`}</span>
      <ChevronDown aria-hidden="true" className={cn("size-3.5 transition-transform", open && "rotate-180")} />
    </UnstyledAction>
  );
}
