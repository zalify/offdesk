/**
 * The board's entry stop: the board's one place in the page's tab order, a
 * region named after the open page and how many items a reader goes
 * through, described by what Return does there (`lib/board-entry.ts`). It
 * lies over the board without taking presses; its keys are the board's
 * (`services/keyboard.ts`).
 */

import { useMemo, type MouseEvent } from 'react';
import { boardPages, countReadableElements } from '@openartifactsai/whiteboard-core';
import { whiteboardRegionLabel } from '../elements/describe.ts';
import { placementHint } from '../lib/item-hints.ts';
import { areaCommentHintText, boardEntryDescribed, boardEntryHint, boardEntryHintText } from '../lib/board-entry.ts';
import { canEditBoard } from '../services/actions.ts';
import { enterBoardFromStop } from '../services/keyboard.ts';
import { PAGE_MESSAGES } from '../services/pages.ts';
import { useBoard } from '../state/board.ts';
import { BOARD_STOP_ID, useBoardEntry } from '../state/board-entry.ts';
import { useTool } from '../state/tool.ts';

/** The id of the stop's description. */
const ENTRY_HINT_ID = 'wb-board-entry-hint';

/** A screen reader's activation (no pointer reaches the stop): Return on it. */
function activate(event: MouseEvent<HTMLDivElement>): void {
  if (event.detail !== 0) return;
  event.currentTarget.focus({ preventScroll: true });
  enterBoardFromStop(false);
}

/** The board's entry stop (see the module comment). */
export function BoardStop() {
  const elements = useBoard((state) => state.board.content.elements);
  const count = useMemo(() => countReadableElements(elements), [elements]);
  const pageName = useBoard((state) => {
    const pages = boardPages(state.whole.content);
    return pages.length > 1 ? pages.find((page) => page.id === state.page)?.name : undefined;
  });
  const tool = useTool((state) => state.tool);
  const stickerArmed = useTool((state) => state.sticker !== undefined);
  const commenting = useTool((state) => state.commentMode);
  const entered = useBoardEntry((state) => state.entered);
  const readOnly = !canEditBoard();
  const placing = !readOnly && placementHint(tool) !== undefined && (tool !== 'sticker' || stickerArmed);
  const empty = count === 0;
  const hint = boardEntryHintText(boardEntryHint({ readOnly, tool, commenting, empty }));
  return (
    <>
      <span hidden id={ENTRY_HINT_ID}>
        {commenting ? `${hint} ${areaCommentHintText()}` : hint}
      </span>
      <div
        id={BOARD_STOP_ID}
        className="wb-stop"
        tabIndex={0}
        role="region"
        aria-label={pageName === undefined ? whiteboardRegionLabel(count) : PAGE_MESSAGES.region(pageName, count)}
        aria-describedby={boardEntryDescribed({ commenting, placing, entered, empty }) ? ENTRY_HINT_ID : undefined}
        onClick={activate}
      />
    </>
  );
}
