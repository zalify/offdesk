/**
 * Where the board's notices and toasts float: a column in the end corner,
 * under the view bar and the find bar, beside the version history and the
 * comment list, above the tool bar (see `NoticeCorner` in the editor kit).
 * A Shell framing the board puts its own toasts under that column.
 */

import { useEffect } from 'react';
import { ALL_COMMENTS_RIGHT, useNoticeCorner } from '@openartifactsai/editor-kit/react';
import { useNoticeCornerState, type CornerFoot, type NoticeCornerParts } from '@openartifactsai/editor-kit';
import { boardComments } from '../collab/comments.ts';
import { setShellReport } from '../services/shell.ts';

const BOARD_NOTICES: NoticeCornerParts = {
  above: '.wb-find-bar',
  toolbars: '[role="toolbar"][data-wb-chrome]:not([data-wb-bar="selection"], .wb-crop-bar)',
  beside: 'aside, [role="complementary"]',
  popups: ':is([role="menu"], [role="dialog"], [role="listbox"])[data-side]:not([data-ending-style])',
  foot: '.wb-foot, .wb-corner-zoom',
};

const reportFoot = (foot: CornerFoot | null): void => setShellReport({ toastPlace: foot ?? undefined });

/** Keeps the board's notice corner while the board is shown, and tells the Shell where its toasts go. */
export function BoardNotices(): null {
  const listOpen = boardComments.store((state) => state.listOpen);
  useNoticeCorner(BOARD_NOTICES, listOpen ? ALL_COMMENTS_RIGHT : 0);
  useEffect(() => {
    reportFoot(useNoticeCornerState.getState().foot);
    const stop = useNoticeCornerState.subscribe((state, previous) => {
      if (state.foot !== previous.foot) reportFoot(state.foot);
    });
    return () => {
      stop();
      reportFoot(null);
    };
  }, []);
  return null;
}
