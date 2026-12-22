/**
 * Collaboration drawings in screen units, above the board: the labels of
 * the agent's claims, other people's cursors (and edge marks), the marks
 * of the comment being written, comment pins and cards, the corner grip
 * of an area being asked or commented about, and this viewer's cursor
 * chat line.
 *
 * The root never takes pointer events itself; only the controls in it do
 * (each carries `data-wb-chrome`, so the board starts no gesture on them).
 */

import { CLAIM_FADE_MS } from '@openartifactsai/whiteboard-core';
import { boardToScreen } from '../lib/camera.ts';
import { useTurn } from '../services/agent-turn.ts';
import { useCamera } from '../state/camera.ts';
import { AreaGrips } from './AreaGrip.tsx';
import { AnnotateLayer } from '@openartifactsai/editor-kit/react';
import { useTool } from '../state/tool.ts';
import { boardComments } from './comments.ts';
import { CommentPins } from './CommentPins.tsx';
import { CursorChatBox } from './CursorChatBox.tsx';
import { useClaimViews, useFading } from './hooks.ts';
import { PeerCursors } from './PeerCursors.tsx';
import { TurnCursor } from '../ui/TurnLayer.tsx';

/**
 * The labels of the agent's claims: what it is doing there, and for whom.
 * While the agent's turn is on (and just after), the agent's cursor says it
 * for the claims asked from this page.
 */
function ClaimLabels() {
  const claims = useFading(useClaimViews(), CLAIM_FADE_MS);
  const camera = useCamera((state) => state.camera);
  const turnOn = useTurn((state) => state.turn.phase === 'working' || state.turn.phase === 'waits' || state.turn.justEnded);
  return (
    <>
      {claims.filter((claim) => !(turnOn && claim.mine)).map((claim) => {
        const at = boardToScreen(camera, { x: claim.frame.x, y: claim.frame.y });
        return (
          <div
            key={claim.key}
            className="wb-claim-label"
            data-leaving={claim.leaving ? '' : undefined}
            style={{ transform: `translate(${at.x}px, ${at.y - 26}px)`, ['--wb-peer' as string]: claim.color }}
            aria-hidden="true"
          >
            <span className="wb-shimmer">{claim.label}…</span>
            {claim.name ? <span className="wb-claim-for">for {claim.name}</span> : null}
          </div>
        );
      })}
    </>
  );
}

/**
 * The marks of the comment being written, in comment mode (the kit's layer: the marks, the one being drawn, the
 * selected one's handles, the field a text mark is typed in). It fills the board's viewport, the box the tools'
 * camera maps; presses reach the tools through the board (`comments.ts`). Marks are this person's own until posted.
 */
function CommentMarks() {
  const commenting = useTool((state) => state.commentMode);
  const annotate = boardComments.annotate;
  if (!commenting || !annotate || !boardComments.canComment()) return null;
  return (
    <div className="wb-annotate-layer" data-no-pan="">
      <AnnotateLayer annotate={annotate} />
    </div>
  );
}

/** Collaboration drawings in screen units (place inside the board's overlay). */
export function CollabOverlay() {
  return (
    <div className="wb-collab-overlay">
      <ClaimLabels />
      <TurnCursor />
      <PeerCursors />
      <AreaGrips />
      <CommentMarks />
      <CommentPins />
      <CursorChatBox />
    </div>
  );
}
