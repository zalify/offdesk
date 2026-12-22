/** Cells changed from their defaults. */
import * as React from 'react';
import { Button } from '../../kit/button.tsx';
import { TooltipGroup } from '../../kit/tooltip.tsx';
import {
  PaneEmptyState,
  PaneRow,
  PaneSection,
  SidePane,
  focusPaneStart,
  useSidePaneCaret,
  revealInSidePane,
} from './side-pane.tsx';
import { defaultValueLabel, defaultsAndLimitsMessages, moreChangedCellsLabel, resetCellLabel } from '../../messages/defaults-and-limits.ts';
import type { CellId } from '../../model/workbook.ts';
import { blockRepeatedEnterOrSpace, useLayerFocusContext } from '../repeated-key-guards.tsx';

/** A cell that holds something other than its default. */
export interface ChangedCell {
  cellId: CellId;
  address: string;
  held: string;
  defaultValue: string;
  mayBeReset: boolean;
}
/** The changed cells as the pane lists them. */
export interface ChangedCellsShown {
  listed: ChangedCell[];
  countNotListed: number;
  mayAnyBeReset: boolean;
}
/** What was done in the pane. */
export type ChangedCellsPaneAct = { kind: 'resetAll' } | { kind: 'reset'; cellId: CellId } | { kind: 'goTo'; cellId: CellId };

export interface ChangedCellRowProps {
  cell: ChangedCell;
  onAct: (act: ChangedCellsPaneAct) => void;
  /** The row's reset button was pressed; it goes away with the row once the cell is reset. */
  onResetPressed: (button: HTMLButtonElement) => void;
}
/** A reset button pressed in the list, and the row it was in, to move the caret to a row near it once it is gone. */
interface ResetPressed {
  button: HTMLButtonElement;
  at: number;
}
export function ChangedCellRow({ cell, onAct, onResetPressed }: ChangedCellRowProps) {
  let { cellId, address, held, defaultValue, mayBeReset } = cell;
  return <PaneRow><Button variant="ghost" className="h-auto min-w-0 flex-1 justify-start py-1 text-start" onClick={() =>
        onAct({
          kind: 'goTo',
          cellId,
        })}><span className="flex min-w-0 flex-col"><span className="flex min-w-0 gap-sm"><span dir="auto" className="truncate">{address}</span><span dir="auto" className="min-w-0 truncate font-medium">{held}</span></span><span dir="auto" className="truncate text-footnote text-secondary">{defaultValueLabel(defaultValue)}</span></span></Button><Button variant="ghost" iconOnly icon="ArrowCounterClockwise" aria-label={resetCellLabel(address)} disabled={!mayBeReset} className="text-secondary" onKeyDownCapture={blockRepeatedEnterOrSpace} onClick={(event: React.MouseEvent<HTMLButtonElement>) => {
          onResetPressed(event.currentTarget);
        onAct({
          kind: 'reset',
          cellId,
        });
      }} /></PaneRow>;
}

export interface ChangedCellsPaneProps {
  pane: ChangedCellsShown | null;
  timesAsked: number;
  paneRef: React.RefObject<HTMLElement | null>;
  paneWidth: number;
  onPaneWidthChange: (width: number) => void;
  onKeyDownInPane: (event: React.KeyboardEvent<HTMLElement>) => void;
  onAct: (act: ChangedCellsPaneAct) => void;
  onPressed?: () => void;
  onShut: () => void;
}
export const ChangedCellsPane = React.memo(function ({
  pane,
  timesAsked,
  paneRef,
  paneWidth,
  onPaneWidthChange,
  onKeyDownInPane,
  onAct,
  onPressed,
  onShut,
}: ChangedCellsPaneProps) {
  let { wasPointerPressedLast } = useLayerFocusContext();
  useSidePaneCaret({
    isOpen: pane !== null,
    timesAsked,
    paneRef,
    putCaretWhereToStart: () =>
      focusPaneStart(paneRef.current, 'start', {
        isByPointer: wasPointerPressedLast(),
      }),
  });
  let listRef = React.useRef<HTMLUListElement>(null);
  let resetPressedRef = React.useRef<ResetPressed | null>(null);
  React.useLayoutEffect(() => {
    let [pressed, list] = [resetPressedRef.current, listRef.current];
    if (pressed === null || pressed.button.isConnected) return;
    resetPressedRef.current = null;
    let { ownerDocument } = pressed.button;
    if (list === null || ownerDocument.activeElement !== ownerDocument.body || !ownerDocument.hasFocus()) return;
    let rowNear = list.children[Math.min(pressed.at, list.children.length - 1)];
    let buttonNear = [...(rowNear?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])].at(-1);
    if (buttonNear === undefined) return;
    buttonNear.focus({
      preventScroll: true,
      focusVisible: !wasPointerPressedLast(),
    });
    revealInSidePane(paneRef.current, buttonNear, true);
  });
  if (
    pane === null)
    return null;
  let { listed, countNotListed, mayAnyBeReset } = pane;
  return <SidePane ref={paneRef} title={defaultsAndLimitsMessages.changedCells()} width={paneWidth} onWidthChange={onPaneWidthChange} onClose={onShut} onKeyDown={onKeyDownInPane} onPressed={onPressed}>{listed.length === 0
        ? <PaneEmptyState title="" hint={defaultsAndLimitsMessages.noneChanged()} />
        : (<PaneSection title={null} className="pt-2"><PaneRow><Button variant="secondary" className="w-full" disabled={!mayAnyBeReset} onClick={() =>
                    onAct({
                      kind: 'resetAll',
                    })}>{defaultsAndLimitsMessages.resetAll()}</Button></PaneRow><TooltipGroup closeDelay={0}><ul ref={listRef} className="flex flex-col">{listed.map((cell, at) =>
                    (<li key={Object.values(cell.cellId).join()}><ChangedCellRow cell={cell} onAct={onAct} onResetPressed={(button) => {
                            resetPressedRef.current = { button, at };
                          }} /></li>),
                  )}</ul></TooltipGroup>{countNotListed > 0 &&
                <p className="px-lg py-1 text-center text-footnote text-muted">{moreChangedCellsLabel(countNotListed)}</p>}</PaneSection>)}</SidePane>;
});
