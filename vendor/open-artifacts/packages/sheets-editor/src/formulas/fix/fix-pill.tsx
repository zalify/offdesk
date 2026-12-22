import { Popover } from '../../kit/popover.tsx';
import type { PopoverPopupProps } from '../../kit/popover.tsx';
import { Button } from '../../kit/button.tsx';
import * as React from 'react';
import { useLastNonNull } from '../../ui/list-under-cell.tsx';
import { cancelEscapeDismissal } from './errors-notice.tsx';
import { Layers } from '../../ui/repeated-key-guards.tsx';
import { popupPropsUnderHeader } from '../../shell/bottom-insets.ts';
import { preventMouseDownDefault } from '../../ui/dom-events.ts';
import { sheetMessages } from '../../i18n/sheet-messages.ts';
import { IS_IOS_BROWSER } from '../../grid/cell-drawing-values.ts';
import type { SheetController } from '../../state/controller.ts';
import type { GridPoint } from '../../grid/geometry.ts';
import { FIX_PILL_ID } from '../../grid/cell-drawing.tsx';
/** A piece of a formula after which a long formula may break onto the next line. */
export interface FormulaBreakPart {
  startsAt: number;
  text: string;
}
/** What the pill does with the fix it shows. */
export type FixPillAct = 'kept' | 'discarded';
/** Tells the page which waiting fix the pointer is over, a little late when it moves from one to another. */
export interface FixPointer {
  isOver(cell: Element | null, at: GridPoint | null): void;
  isOnPill(isOnPill: boolean): void;
  stop: () => void;
  forget(): void;
}
/** What the pill shows, kept while it closes. */
interface FixPillContent {
  /** The cell's address, `null` when it is not to be named. */
  cell: string | null;
  shown: string;
  formulaIfCut: string | null;
  cellHeight: number;
}
/** A pointing that waits for its delay to pass. */
interface PointingLater {
  cell: Element | null;
  at: GridPoint | null;
}
export function formulaBreakParts(formula: string): FormulaBreakPart[] {
  let startsAt = 0;
  return formula.split(/(?<=[,;+\-*/&^<>=])(?![<>=])/).map((partText) => {
    let part = {
      startsAt,
      text: partText,
    };
    startsAt += partText.length;
    return part;
  });
}
export function createFixPointer(store: Pick<SheetController, 'dispatch'>): FixPointer {
  let cellPointedAt: Element | null | undefined = null;
  let pending: PointingLater | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopWaiting = () => {
    if (timer !== null) clearTimeout(timer);
    [timer, pending] = [null, null];
  };
  let pointAt = (cell: Element | null, at: GridPoint | null) => {
    stopWaiting();
    cellPointedAt = cell;
    store.dispatch({
      kind: 'fixPointedAt',
      at,
    });
  };
  let pointAtLater = (cell: Element | null, at: GridPoint | null) => {
    pending = {
      cell,
      at,
    };
    timer ??= setTimeout(() => {
      if (pending !== null) pointAt(pending.cell, pending.at);
    }, FIX_POINTED_AT_DELAY_MS);
  };
  return {
    isOver(cell, at) {
      if (cell === cellPointedAt) stopWaiting();
      else if (cellPointedAt === null || cellPointedAt === undefined) pointAt(cell, at);
      else pointAtLater(cell, at);
    },
    isOnPill(isOnPill) {
      if (isOnPill) stopWaiting();
      else if (cellPointedAt !== null) pointAtLater(null, null);
    },
    stop: stopWaiting,
    forget() {
      if (pending === null) cellPointedAt = undefined;
      else pointAt(pending.cell, pending.at);
    },
  };
}
export function useFixPointer(store: Pick<SheetController, 'dispatch'>, pill: string | null): FixPointer {
  let fixPointer = React.useMemo(() => createFixPointer(store), [store]);
  React.useEffect(() => {
    if (pill === null) fixPointer.forget();
  }, [fixPointer, pill]);
  React.useEffect(() => fixPointer.stop, [fixPointer]);
  return fixPointer;
}
interface FixPillShownViewProps {
  shown: string;
  isHidden: boolean;
}
export function FixPillShownView({ shown, isHidden }: FixPillShownViewProps) {
  let isQuoted = shown.length > 1 && shown.startsWith(QUOTE_CHARACTER) && shown.endsWith(QUOTE_CHARACTER);
  return <span aria-hidden={isHidden || undefined} className="text-body me-auto flex max-w-48 min-w-0 pe-1 tabular-nums">{isQuoted &&
        <span className="flex-none">{QUOTE_CHARACTER}</span>}<bdi className={isQuoted ? 'overflow-hidden text-ellipsis whitespace-pre' : 'truncate'}>{isQuoted ? shown.slice(1, -1) : shown}</bdi>{isQuoted &&
        <span className="flex-none">{QUOTE_CHARACTER}</span>}</span>;
}
interface FixPillViewProps {
  cellKey: string | null;
  cell: string | null;
  shown: string | null;
  formulaIfCut: string | null;
  cellHeight: number;
  anchor: PopoverPopupProps['anchor'];
  side: 'left' | 'right' | null;
  onActedOn: (act: FixPillAct) => void;
  onPointed: (isOnPill: boolean) => void;
  /** With a keyboard the pill is left to the cell's own words; without one it is read and named for its cell. */
  isKeyboardLikely: boolean;
  onGoneWithFocus: () => void;
}
export function FixPillView({
  cellKey,
  cell,
  shown,
  formulaIfCut,
  cellHeight,
  anchor,
  side,
  onActedOn,
  onPointed,
  isKeyboardLikely,
  onGoneWithFocus,
}: FixPillViewProps) {
  const pillContent = React.useMemo(
      (): FixPillContent | null =>
        shown === null
          ? null
          : {
              cell,
              shown,
              formulaIfCut,
              cellHeight,
            },
      [cell, shown, formulaIfCut, cellHeight],
    ),
    contentShown: FixPillContent | null = useLastNonNull(pillContent),
    sideShown: 'left' | 'right' | null = useLastNonNull(side),
    isFormulaShown = contentShown !== null && contentShown.formulaIfCut !== null,
    popupRef = React.useRef<HTMLDivElement | null>(null);
  React.useLayoutEffect(() => {
    let popup = popupRef.current;
    if (!isKeyboardLikely && cellKey === null && popup?.contains(popup.ownerDocument.activeElement) === !0) onGoneWithFocus();
  }, [isKeyboardLikely, cellKey, onGoneWithFocus]);
  let cellNamed = isKeyboardLikely ? null : (contentShown?.cell ?? null),
    partProps = fixPillPartProps(isKeyboardLikely);
  return <Popover.Root open={cellKey !== null} onOpenChange={cancelEscapeDismissal}><Layers.Card mode="beside" {...popupPropsUnderHeader()} ref={popupRef} anchor={anchor} side={sideShown ?? 'right'} align={isFormulaShown ? 'end' : 'center'} alignOffset={isFormulaShown ? (contentShown.cellHeight - FIX_PILL_ROW_HEIGHT) / 2 : 0} sideOffset={FIX_PILL_SIDE_OFFSET} padding="none" {...partProps.popup} data-pill-of-fix={!0} className="flex flex-col before:absolute before:inset-y-0 before:-left-1 before:w-1 data-[side=left]:before:-right-1 data-[side=left]:before:left-auto" onMouseDown={preventMouseDownDefault} onPointerEnter={() => onPointed(!0)} onPointerLeave={() => onPointed(!1)}>{contentShown !== null &&
        contentShown.formulaIfCut !== null &&
        (<div aria-hidden={!isKeyboardLikely || void 0} tabIndex={-1} className="text-body min-h-0 overflow-y-auto px-2 pt-2 font-mono wrap-anywhere">{formulaBreakParts(contentShown.formulaIfCut).map(({ startsAt, text }) =>
            <React.Fragment key={startsAt}>{text}<wbr /></React.Fragment>,
          )}</div>)}<div {...partProps.row} className="flex h-7 flex-none items-center justify-end gap-0.5 ps-2 pe-0.5 whitespace-nowrap"><FixPillShown shown={contentShown?.shown ?? ''} isHidden={!isKeyboardLikely} /><Button variant="ghost" size="xs" iconOnly={!0} icon="Check" tabIndex={-1} aria-label={cellNamed === null ? sheetMessages.keepThisFix() : sheetMessages.keepFixIn(cellNamed)} onClick={() => onActedOn('kept')} /><Button variant="ghost" size="xs" iconOnly={!0} icon="X" tabIndex={-1} aria-label={cellNamed === null ? sheetMessages.discardThisFix() : sheetMessages.discardFixIn(cellNamed)} onClick={() => onActedOn('discarded')} /></div></Layers.Card></Popover.Root>;
}
export const FIX_PILL_SIDE_OFFSET = 4;
export const FIX_PILL_ROW_HEIGHT = 28;
export const FIX_POINTED_AT_DELAY_MS = 150;
export const fixWaitingUnderPointer = ({ target }: Pick<MouseEvent, 'target'>): Element | null =>
  target instanceof Element ? target.closest('[data-fix-waits]') : null;
export const pointClampedToRight = (element: Element, { clientX, clientY }: Pick<MouseEvent, 'clientX' | 'clientY'>) => ({
  clientX: Math.min(clientX, element.getBoundingClientRect().right - 1),
  clientY,
});
export const QUOTE_CHARACTER = '"';

export interface FixPillPartProps {
  popup: React.HTMLAttributes<HTMLElement>;
  row: React.HTMLAttributes<HTMLElement>;
}
export const fixPillPartProps = (isKeyboardLikely: boolean): FixPillPartProps =>
  isKeyboardLikely
    ? {
        popup: {
          'aria-hidden': !0,
        },
        row: {},
      }
    : IS_IOS_BROWSER
      ? {
          popup: {
            role: 'presentation',
            id: FIX_PILL_ID,
          },
          row: {},
        }
      : {
          popup: {
            role: 'presentation',
          },
          row: {
            id: FIX_PILL_ID,
          },
        };
export const FixPillShown = React.memo(FixPillShownView);
export const FixPill = React.memo(FixPillView);
