import * as React from 'react';
import { Button } from '../kit/button.tsx';
import { Icon } from '../kit/icon.tsx';
import { Spinner } from '../kit/spinner.tsx';
import { ContentsBox } from '../ui/contents-box.tsx';
import { WordsWithColumnNames } from '../ui/card-rows.tsx';
import { preventMouseDownDefault } from '../ui/dom-events.ts';
import { ConnectedTableRefreshTime, ConnectedTableActionButtons } from '../export/google-sheets-send-notice.tsx';
import type { MessagePart } from '../i18n/messages.ts';
import type { StyleWithVariables } from '../grid/cell-drawing.tsx';
import { connectedTableMessages } from './connected-table-messages.ts';
import { OverflowTooltip } from '../kit/tooltip.tsx';
import { joinAsUnitList } from './sort-filter-labels.ts';
import type { ConnectedTableBarShown } from './connected-table-view.ts';

export interface ConnectedTableBarProps {
  ref: React.Ref<HTMLFieldSetElement>;
  bar: ConnectedTableBarShown;
  howItStandsInWords: MessagePart[];
  /** `null` when the table cannot be refreshed from here. */
  onRefresh: (() => void) | null;
  /** `null` when the agent cannot be asked from here. */
  onAgentAsked: (() => void) | null;
  onRefusalSentAway: () => void;
  onSourceToggled: () => void;
  /** The side pane is open but hidden, as the sheet is too narrow for it; the source button then shows unpressed. */
  isPaneHidden: boolean;
  hasUnsavedEdits: boolean;
  onKeyDown: (keyEvent: React.KeyboardEvent) => void;
  className: string;
  style: StyleWithVariables;
}

export let ConnectedTableBar = React.memo(function ({ ref, ...props }: ConnectedTableBarProps) {
  let { bar } = props;
  let { connector, stands, tablesAwaited } = bar;
  let tellsOfIssue = bar.isAmiss && !bar.hasNoRecords;
  let isStandingShown = bar.isLoading || !bar.hasNoRecords;
  let isLabelShown = !tellsOfIssue || tablesAwaited !== null;
  let areActionsShown = tablesAwaited === null ? !bar.hasNoRecords : !bar.isLoading;
  let labelId = React.useId();
  return <fieldset ref={ref} aria-labelledby={labelId} className={`sheet-own-filter-bar sheet-connected-table-bar ${props.className}`} style={props.style}><ContentsBox onMouseDown={preventMouseDownDefault} onKeyDown={props.onKeyDown}><div className="sheet-connected-table-parts" data-names-tables={tablesAwaited === null ? undefined : tablesAwaited.length === 1 ? 'one' : 'several'}><span aria-hidden className="sheet-connected-table-sign" data-tells-of={tellsOfIssue ? (stands.kind === 'refused' ? 'refusal' : 'rowsAmiss') : undefined}>{bar.isLoading && !bar.hasNoRecords
                ? <Spinner size="sm" inheritColor />
                : <Icon name={tellsOfIssue ? 'Warning' : 'Database'} size="sm" />}</span><div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-sm gap-y-xs"><bdi id={labelId} className={isLabelShown ? 'min-w-0 truncate font-medium' : 'sr-only'}>{tablesAwaited === null
                    ? (connector ?? connectedTableMessages.connectedTable())
                    : <OverflowTooltip side="bottom">{joinAsUnitList(tablesAwaited)}</OverflowTooltip>}</bdi><span className={`min-w-0 flex-1 overflow-hidden wrap-anywhere ${tellsOfIssue ? 'basis-40 text-primary' : 'basis-20 text-secondary'}`}>{stands.kind === 'current' && !tellsOfIssue
                    ? <ConnectedTableRefreshTime fetchedAtMs={stands.fetchedAtMs} inFull={props.howItStandsInWords} />
                    : isStandingShown &&
                      <WordsWithColumnNames words={props.howItStandsInWords} />}</span><span className="ms-auto flex flex-wrap items-center justify-end gap-x-sm gap-y-xs">{areActionsShown &&
                    <ConnectedTableActionButtons {...props} size="xs" />}{connector !== null &&
                    tablesAwaited === null &&
                    <Button variant="ghost" size="xs" pressed={bar.isPaneOpen && !props.isPaneHidden} pressedVariant="selected" onClick={props.onSourceToggled}>{connectedTableMessages.source()}</Button>}{stands.kind === 'refused' &&
                    isStandingShown &&
                    <Button variant="ghost" size="xs" iconOnly icon={<Icon name="X" size="sm" />} aria-label={connectedTableMessages.dismiss()} onClick={props.onRefusalSentAway} />}</span></div></div></ContentsBox></fieldset>;
});
