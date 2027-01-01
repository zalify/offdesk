"use client";

/** What the person can answer from a list. The catalogue is in docs/STYLEGUIDE.md. */
import { useI18n } from "@/lib/i18n";
import { useOdkUiStore } from "@/lib/odkUiStore";
import { usePageFrame } from "./layout";
import { NoticeBannerAction, UnstyledAction } from "./patterns";

export interface AskChoice {
  /** Where the tap is recorded (`runTrackedAction`): the request and the answer. */
  key: string;
  label: string;
  onChoose: () => unknown;
  /** It can be taken back, and then given again. */
  repeats?: boolean;
}

/** A `ListRow`'s `answers`: what it asks about word for word, and the answers; the first is the main one. */
export function ListAnswers({
  detail,
  choices,
  failure,
  onOpen,
}: {
  /** What it is about word for word: a command. */
  detail?: string;
  choices: readonly AskChoice[];
  /** Said when an answer didn't go through; pressing it opens the row. */
  failure?: string;
  onOpen: () => void;
}) {
  const touch = usePageFrame().density === "touch";
  const { locale } = useI18n();
  const states = useOdkUiStore((s) => s.actionStates);
  const running = choices.some((choice) => states[choice.key]?.status === "running");
  const failed = choices.some((choice) => states[choice.key]?.status === "failed");
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      {detail ? (
        <code className="line-clamp-2 w-full rounded-md bg-muted px-1.5 py-1 font-mono text-xs [overflow-wrap:anywhere]">
          {detail}
        </code>
      ) : null}
      <div className="flex w-full flex-wrap gap-2">
        {choices.map((choice, index) => (
          <NoticeBannerAction
            key={choice.key}
            actionKey={choice.key}
            onAction={choice.onChoose}
            disableWhenDone={!choice.repeats}
            variant={index === 0 ? "primary" : "outline"}
            size={touch ? "default" : "sm"}
            disabled={running}
            className="max-w-full"
          >
            <span className="block truncate">{choice.label}</span>
          </NoticeBannerAction>
        ))}
      </div>
      {failed ? (
        <UnstyledAction onClick={onOpen} className="text-left text-sub text-danger">
          {failure ??
            (locale === "zh-CN" ? "没发出去，打开对话再答" : "Not sent. Open the chat to answer")}
        </UnstyledAction>
      ) : null}
    </div>
  );
}
