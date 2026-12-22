import * as React from 'react';
import { Button } from '../kit/button.tsx';
import { Tooltip } from '../kit/tooltip.tsx';
import { Icon } from '../kit/icon.tsx';
import { formulaBarCellAnnouncement, goToAddressLabel } from '../messages/import.ts';
import { INTERACTIVE_SHEET_WORDS } from '../messages/line-groups.ts';
import { shortenFoundText } from '../ui/find.ts';
import { LiveAnnouncer } from '../ui/live-announcer.tsx';
import { GOES_TO_CELL_BEHIND_ATTRIBUTE } from './focus-left.tsx';
import type { CellBehindToSay, CellOfInteractivePlace } from '../state/places.ts';
export interface CellBehindBarProps {
  cell: CellOfInteractivePlace | null;
  areCellsOffered: boolean;
  canWrite: boolean;
  isDrawn: boolean;
  onGoneTo: (cell: CellOfInteractivePlace) => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void;
}
/** The bar that names the cell behind an interactive view and goes to it. */
export function CellBehindBar({ cell, areCellsOffered, canWrite, isDrawn, onGoneTo, onKeyDown }: CellBehindBarProps) {
  let address = cell === null ? '' : `${cell.sheetName}!${cell.address}`;
  let isWayShown = cell === null && (areCellsOffered || canWrite);
  return <div className={`sheet-cell-behind flex min-w-0 flex-1 ${isWayShown && !isDrawn ? 'invisible' : ''}`}>{cell !== null &&
      <span className="sheet-address-before-formula"><Tooltip content={goToAddressLabel(address)} side="bottom"><Button variant="ghost" size="sm" className="max-w-full text-secondary tabular-nums" aria-label={goToAddressLabel(address)} aria-description={cell.text} {...{
              [GOES_TO_CELL_BEHIND_ATTRIBUTE]: true,
            }} onClick={() => onGoneTo(cell)} onKeyDown={onKeyDown}><span className="flex min-w-0"><span className="truncate">{cell.sheetName}</span><span className="flex-none">{address.slice(cell.sheetName.length)}</span></span></Button></Tooltip></span>}{(cell !== null || isWayShown) &&
      <span className="relative flex min-w-0 flex-1"><span aria-hidden className="sheet-formula-sign"><Icon name="Function" size="md" /></span>{cell === null
          ? <span className="sheet-cell-behind-text truncate text-secondary">{areCellsOffered ? INTERACTIVE_SHEET_WORDS.wayToCell() : INTERACTIVE_SHEET_WORDS.wayToWrittenCell()}</span>
          : <span key={address} className="sheet-cell-behind-text scroll-fade-x overflow-x-auto overflow-y-hidden select-text" data-shows-formula={cell.text.startsWith('=') || undefined}>{cell.text}</span>}</span>}</div>;
}
/** Says the address and contents of the cell behind the place just written in an interactive sheet. */
export function CellAddressAnnouncement({ cell }: { cell: CellBehindToSay | null }) {
  return <LiveAnnouncer words={cell !== null && formulaBarCellAnnouncement(cell.address, shortenFoundText(cell.text))} timesSaid={cell?.nth ?? 0} />;
}
