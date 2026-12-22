/**
 * Comment pins on the board (screen units), their cards and the composer of
 * a new comment: the editor kit's (`CommentPins`, CommentViews.tsx), the same
 * as every other editor's, placed with the board's anchors. A pin can be
 * dragged to re-anchor its thread. Outside comment mode the pins can be
 * hidden (`pins-choice.ts`): the open comment's and a draft's still show.
 *
 * The kit's views stop React's events; the board listens natively, so they
 * sit in a `data-wb-chrome` wrapper, which the board's gestures skip.
 *
 * Comment text, labels and author names are untrusted: rendered as text.
 */

import { uiText } from '../i18n/locale.ts';
import { useCallback, useMemo } from 'react';
import type { CommentThread } from '@openartifactsai/runtime';
import { elementBounds } from '@openartifactsai/whiteboard-core';
import { CommentPins as SharedPins, type AgentBadge } from '@openartifactsai/editor-kit/react';
import type { Box, Camera, PinPlace, Point } from '@openartifactsai/editor-kit';
import { surfaceRef } from '../canvas/surface.ts';
import { useAgent } from '../services/agent.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { useMeasures } from '../state/measures.ts';
import { useTool } from '../state/tool.ts';
import { anchorPlace, boardComments, isCommentDraft, pointCommentDraft, type BoardAnchor } from './comments.ts';
import { usePinsChoice } from './pins-choice.ts';

/** What the agent has done with a thread, in words. */
export function agentStateLabel(thread: CommentThread): string | undefined {
  switch (thread.agent?.status) {
    case 'pending':
      return uiText('Sent to the agent');
    case 'delivered':
      return uiText('The agent has it');
    case 'replied':
      return uiText('The agent replied');
    default:
      return undefined;
  }
}

/** The agent as the comment cards show it. */
export function useAgentBadge(): AgentBadge {
  const available = useAgent((state) => state.available);
  const name = useAgent((state) => state.name);
  const wakesIdle = useAgent((state) => state.wakesIdle);
  const unowned = useAgent((state) => state.unowned);
  const session = useAgent((state) => state.session);
  return useMemo(() => ({ available, name, wakesIdle, ...(unowned ? { unowned: true } : {}), ...(session ? { session } : {}) }), [available, name, wakesIdle, unowned, session]);
}

/** The zoom bar on the board (px from its top left): pins there move to the edge's tab. */
function zoomBarBoxes(): Box[] {
  const surface = surfaceRef.current;
  if (!surface) return [];
  const origin = surface.getBoundingClientRect();
  return [...document.querySelectorAll('[data-wb-region="zoom"]')].flatMap((bar): Box[] => {
    const at = bar.getBoundingClientRect();
    return at.width > 0 && at.height > 0 ? [{ x: at.left - origin.left, y: at.top - origin.top, w: at.width, h: at.height }] : [];
  });
}

/**
 * A comment with marks on something since deleted keeps a faded pin where its marks were (on their page), so its
 * card, with the picture of the marks as they were posted, still opens. Other comments on deleted things show none.
 */
function marksPlace(encoded: string, page: string): PinPlace | null {
  for (const thread of boardComments.store.getState().threads) {
    if (thread.anchor !== encoded) continue;
    const annotation = thread.messages.find((message) => message.annotation)?.annotation;
    if (!annotation || (annotation.space.at?.page ?? page) !== page) continue;
    const { frame } = annotation;
    return { world: { x: frame.x + frame.w, y: frame.y }, state: 'detached' };
  }
  return null;
}

/** Every comment pin in view, the open card and the composer. */
export function CommentPins() {
  const elements = useBoard((state) => state.board.content.elements);
  const page = useBoard((state) => state.page);
  const measures = useMeasures((state) => state.measures);
  const board = useCamera((state) => state.camera);
  const width = useCamera((state) => state.width);
  const height = useCamera((state) => state.height);
  const agent = useAgentBadge();
  const commenting = useTool((state) => state.commentMode);
  const pinsHidden = usePinsChoice((state) => state.hidden) && !commenting;
  const openAnchor = boardComments.store((state) => (state.active === null ? undefined : state.threads.find((thread) => thread.id === state.active)?.anchor));
  const parked = boardComments.store((state) => state.parked?.anchor);
  // The board's camera names the board point at the top-left (screen = (board - camera) × zoom); the kit's is an offset.
  const camera = useMemo((): Camera => ({ x: -board.x * board.zoom, y: -board.y * board.zoom, zoom: board.zoom }), [board]);
  const viewport = useMemo(() => ({ width, height }), [width, height]);

  const place = useCallback(
    (anchor: BoardAnchor): PinPlace | null => {
      // A comment being written sits where it was clicked (an area's top-right corner; a drawing's at the corner it is pinned to).
      if (isCommentDraft(anchor) && !anchor.inked) return { world: 'w' in anchor.at ? { x: anchor.at.x + anchor.at.w, y: anchor.at.y } : anchor.at, state: 'ok' };
      if (pinsHidden && anchor !== parked && !isCommentDraft(anchor) && anchor.anchor !== openAnchor) return null;
      const at = anchorPlace(anchor.anchor, elements, measures, board.zoom);
      return at ? { world: at.point, state: 'ok' } : marksPlace(anchor.anchor, page);
    },
    [elements, measures, board.zoom, pinsHidden, parked, openAnchor, page],
  );
  // The open comment's element is outlined (an area's box is drawn on the board: CollabBoardLayer.tsx).
  const highlight = useCallback(
    (anchor: BoardAnchor): Box | null => {
      if (isCommentDraft(anchor) && 'w' in anchor.at) return null;
      const at = anchorPlace(anchor.anchor, elements, measures, board.zoom);
      if (!at || at.rect) return null;
      const element = at.id ? elements.find((other) => other.id === at.id) : undefined;
      return (element && elementBounds(element, measures)) ?? null;
    },
    [elements, measures, board.zoom],
  );
  // A dragged pin lands on the element under its tip, at that point.
  const anchorAt = useCallback((world: Point): BoardAnchor => pointCommentDraft(world, elements, measures, board.zoom), [elements, measures, board.zoom]);

  return (
    <div data-wb-chrome="" className="contents" {...(pinsHidden ? { 'data-wb-pins-hidden': '' } : {})}>
      <SharedPins<BoardAnchor> comments={boardComments} camera={camera} viewport={viewport} place={place} highlight={highlight} anchorAt={anchorAt} agent={agent} avoid={zoomBarBoxes} />
    </div>
  );
}
