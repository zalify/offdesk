"use client";

/** What waits for the person, over a list. The catalogue is in docs/STYLEGUIDE.md. */
import * as React from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { useOdkUiStore } from "@/lib/odkUiStore";
import { Button } from "./controls";
import { usePageFrame } from "./layout";
import { NoticeBannerAction, UnstyledAction } from "./patterns";

export interface AskChoice {
  /** Where the tap is recorded (`runTrackedAction`): the request and the answer. */
  key: string;
  label: string;
  onChoose: () => unknown;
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
  onOpen,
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
  onOpen: () => void;
  /** An `AgentFigure`; it brings its plate. */
  figure: React.ReactNode;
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
              touch ? "text-[15px]" : "text-sm",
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
          {choices.length > 0 ? (
            choices.map((choice, index) => (
              <NoticeBannerAction
                key={choice.key}
                actionKey={choice.key}
                onAction={choice.onChoose}
                variant={index === 0 ? "primary" : "outline"}
                size={size}
                disabled={running}
                className="max-w-full"
              >
                <span className="block truncate">{choice.label}</span>
              </NoticeBannerAction>
            ))
          ) : (
            <Button variant="primary" size={size} onClick={onOpen}>
              {open}
            </Button>
          )}
        </div>
        {failed ? (
          <UnstyledAction onClick={onOpen} className="mt-1.5 text-left text-xs text-danger">
            {locale === "zh-CN" ? "没发出去，打开对话再答" : "Not sent. Open the chat to answer"}
          </UnstyledAction>
        ) : null}
      </div>
      <div aria-hidden="true" className={cn("flex shrink-0", touch ? "w-28" : "w-[88px]")}>
        {figure}
      </div>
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
            touch ? "text-[15px]" : "text-[13.5px]",
          )}
        >
          {title}
        </span>
        <span className={cn("truncate text-muted-foreground", touch ? "text-[13px]" : "text-xs")}>
          {meta}
        </span>
      </span>
      <Button variant="outline" size={touch ? "default" : "sm"} onClick={onOpen}>
        {open}
      </Button>
    </div>
  );
}
