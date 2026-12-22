import * as React from 'react';
import { Button } from '../kit/button.tsx';
import { Tooltip, TOOLTIP_DOTTED_UNDERLINE_CLASSES } from '../kit/tooltip.tsx';
import { ContentsBox } from '../ui/contents-box.tsx';
import { preventMouseDownDefault } from '../ui/dom-events.ts';
import { WordsWithColumnNames } from '../ui/card-rows.tsx';
import { useCurrentSheetTime } from '../charts/chart-notices.tsx';
import { localeForSheetFormatting } from '../i18n/messages.ts';
import { sheetMessages } from '../i18n/sheet-messages.ts';
import { RECORD_HEIGHT_PX } from '../tables/records-view.tsx';
import { connectedTableMessages, connectedTableUpdatedWords } from '../tables/connected-table-messages.ts';
import type { MessagePart } from '../i18n/messages.ts';
import type { ConnectedTableBarShown } from '../tables/connected-table-view.ts';

/** What the buttons of a connected table's bar or empty message act with. */
export interface ConnectedTableActions {
  bar: ConnectedTableBarShown;
  /** `null` when the table cannot be refreshed from here. */
  onRefresh: (() => void) | null;
  /** `null` when the agent cannot be asked from here. */
  onAgentAsked: (() => void) | null;
  hasUnsavedEdits: boolean;
}
export interface ConnectedTableActionButtonsProps extends ConnectedTableActions {
  size: 'xs' | 'sm';
}
export function ConnectedTableActionButtons({
  bar,
  onRefresh,
  onAgentAsked,
  hasUnsavedEdits,
  size,
}: ConnectedTableActionButtonsProps) {
  return (
    <>
      {bar.wayOut === 'askAgent' && onAgentAsked !== null && (
        <Button variant="secondary" size={size} disabled={hasUnsavedEdits} onClick={onAgentAsked}>
          {sheetMessages.askAgentToFix()}
        </Button>
      )}
      {onRefresh !== null && (
        <Button variant="secondary" size={size} disabled={bar.isRefreshUnderWay} onClick={onRefresh}>
          {bar.hasBeenFetched ? connectedTableMessages.refresh() : connectedTableMessages.loadData()}
        </Button>
      )}
    </>
  );
}
export interface ConnectedTableIssueMessageProps extends ConnectedTableActions {
  whyInWords: MessagePart[];
  onKeyDown: (event: React.KeyboardEvent) => void;
  zoom: number;
  /** How far the find bar over the records reaches down, in pixels; the message sits below it. */
  reachOfFindBar: number;
  ref?: React.Ref<HTMLDivElement>;
}
/** Takes the place of the records when a connected table has none to show. */
export function ConnectedTableIssueMessage({
  whyInWords,
  onKeyDown,
  zoom,
  reachOfFindBar,
  ref,
  ...actions
}: ConnectedTableIssueMessageProps) {
  return (
    <ContentsBox onMouseDown={preventMouseDownDefault} onKeyDown={onKeyDown}>
      <div ref={ref} className="sheet-no-records" style={{ top: RECORD_HEIGHT_PX * zoom + reachOfFindBar }}>
        <span className="text-body font-medium wrap-anywhere text-primary">
          <WordsWithColumnNames words={whyInWords} />
        </span>
        <span className="flex flex-wrap justify-center gap-sm empty:hidden">
          <ConnectedTableActionButtons {...actions} size="sm" />
        </span>
      </div>
    </ContentsBox>
  );
}
const SECONDS_IN_UNIT: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 31536000],
  ['month', 2592000],
  ['week', 604800],
  ['day', 86400],
  ['hour', 3600],
  ['minute', 60],
];
const calendarDayOf = (when: Date): number => Date.UTC(when.getFullYear(), when.getMonth(), when.getDate()) / 86400000;
/** How long ago a time was, in the shortest words: under a minute is "now", a day counts calendar days. */
export function shortTimeAgo(atMs: number, nowMs: number, locale: string): string {
  let format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'narrow' });
  let seconds = Math.round((atMs - nowMs) / 1000);
  let [unit, size] = SECONDS_IN_UNIT.find(([, each]) => Math.abs(seconds) >= each) ?? [null, 0];
  if (unit === null) return format.format(0, 'second');
  return format.format(
    unit === 'day' ? calendarDayOf(new Date(atMs)) - calendarDayOf(new Date(nowMs)) : Math.round(seconds / size),
    unit,
  );
}
/** When the table was last fetched, with the whole of how it stands in a tooltip. */
export function ConnectedTableRefreshTime({ fetchedAtMs, inFull }: { fetchedAtMs: number; inFull: MessagePart[] }) {
  let nowMs = useCurrentSheetTime() ?? fetchedAtMs;
  let ago = shortTimeAgo(Math.min(fetchedAtMs, nowMs), nowMs, localeForSheetFormatting('RelativeTimeFormat'));
  return (
    <Tooltip content={<WordsWithColumnNames words={inFull} />} side="bottom" multiline>
      <span tabIndex={0} className={TOOLTIP_DOTTED_UNDERLINE_CLASSES}>
        {connectedTableUpdatedWords(ago)}
      </span>
    </Tooltip>
  );
}
