import { Button } from '../kit/button.tsx';
import * as React from 'react';
import type { PaneRect } from '../grid/geometry.ts';
import { askSentToChatWords, chartMessages, type AskSentToChat } from '../messages/charts.ts';
import { LiveAnnouncer } from '../ui/live-announcer.tsx';
/** Asks the agent in the chat to fix a chart, in the words given. */
export type AskAgentToFixChart = (words: string) => Promise<AskSentToChat>;
/** What a placed view gives the notices inside it that may offer a fix. */
export interface PlacedViewFix {
  /** Told when a notice comes, and whether it offers to ask the agent for a fix. */
  noticeCame: (hasFixButton: boolean) => void;
  ask: AskAgentToFixChart | null;
  /** Whether the chart is big enough to show a button in its notice. */
  hasRoomForButton: boolean;
  giveChartCaret: () => void;
}
export function PlacedViewFixOffer(words: string | null) {
  let { noticeCame, ask } = React.use(PlacedViewFixContext);
  let hasWords = words !== null;
  let canAsk = hasWords && ask !== null;
  React.useEffect(() => {
    if (hasWords) noticeCame(canAsk);
  }, [hasWords, canAsk, noticeCame]);
  if (words === null || ask === null) return null;
  return <PlacedViewFixAsk key={words} words={words} ask={ask} />;
}

interface ChartCaretButtonProps {
  onClick: () => void;
  children: React.ReactNode;
}
/** A button in a chart's notice that gives the caret back to the chart when it goes away while it has it. */
export function ChartCaretButton({ onClick, children }: ChartCaretButtonProps) {
  let { giveChartCaret } = React.use(PlacedViewFixContext),
    buttonRef = React.useRef<HTMLButtonElement>(null);
  return (
    React.useLayoutEffect(() => {
      let button = buttonRef.current,
        ownerDocument = button?.ownerDocument;
      return () => {
        if (ownerDocument !== void 0 && ownerDocument.activeElement === button && ownerDocument.hasFocus()) giveChartCaret();
      };
    }, [giveChartCaret]),
    (<span className={`${FIX_OF_PLACED_VIEW_CLASS} inline-flex flex-none`}><Button ref={buttonRef} variant="secondary" size="sm" tabIndex={0} onClick={onClick}>{children}</Button></span>)
  );
}

/** The button that asks the agent to fix a chart, with what came of the last ask under it (or beside it, in a toast). */
export function PlacedViewFixAsk({ words, ask, isInToast = !1 }: AskAgentToFixViewProps) {
  let [answer, setAnswer] = React.useState<AnswerOfFixAsk>({
      became: null,
      nth: 0,
    }),
    answerWords = answer.became === null ? null : askSentToChatWords(answer.became);
  return <div className={isInToast ? 'flex items-center gap-sm' : 'relative flex w-full justify-center'}><ChartCaretButton onClick={() => {
          (setAnswer(({ nth }) => ({
            became: null,
            nth: nth + 1,
          })),
            ask(words).then((became) =>
              setAnswer(({ nth }) => ({
                became,
                nth,
              })),
            ));
        }}>{chartMessages.askAgentToFix()}</ChartCaretButton><p aria-hidden={!0} className={`text-footnote text-secondary ${isInToast ? '' : 'absolute inset-x-0 top-full mt-xs'}`}>{answerWords}</p><LiveAnnouncer words={answerWords} timesSaid={answer.nth} /></div>;
}
interface AskAgentToFixViewProps {
  words: string;
  ask: AskAgentToFixChart;
  isInToast?: boolean;
}
/** What came of the last ask, and how many asks there have been. */
interface AnswerOfFixAsk {
  became: AskSentToChat | null;
  nth: number;
}
export const FIX_OF_PLACED_VIEW_CLASS = 'sheet-fix-of-placed-view';
export const LEAST_VIEW_SIZE_FOR_FIX = {
  width: 240,
  height: 128,
};
export const isViewBigEnoughForFix = (size: Pick<PaneRect, 'width' | 'height'>) =>
  size.width >= LEAST_VIEW_SIZE_FOR_FIX.width && size.height >= LEAST_VIEW_SIZE_FOR_FIX.height;
export const PlacedViewFixContext = React.createContext<PlacedViewFix>({
  noticeCame: () => {},
  ask: null,
  hasRoomForButton: false,
  giveChartCaret: () => {},
});
