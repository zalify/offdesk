/**
 * What other people are drawing that has no element yet, inside the
 * collaboration layer (board units): the pen stroke and the arrow they are
 * drawing, in the ink they will have, as this page draws its own. (Elements
 * a peer moves, resizes or turns are drawn by the element layer itself, see
 * `peer-hands.ts`.) A sketch fades a little once its gesture closed, until
 * its element arrives.
 */

import { memo, useMemo } from 'react';
import { FIRST_PAGE_ID, type ColorScheme } from '@openartifactsai/whiteboard-core';
import { BrushPaint } from '../elements/BrushPaint.tsx';
import { elementInkColor } from '../export/look.ts';
import { draftArrowLook } from '../lib/arrow-draft.ts';
import { LINE_EDGE, edgesLinesInHand } from '../lib/line-edges.ts';
import { useColorScheme } from '../state/theme.ts';
import { useBoard } from '../state/board.ts';
import { usePeerGestures } from './live-gestures.ts';
import { handSketches, type PeerHand } from './peer-hands.ts';
import { useCollabPeers } from './peers.ts';

const PeerSketch = memo(function PeerSketch({ hand, scheme, edged }: { hand: PeerHand; scheme: ColorScheme; edged: boolean }) {
  const sketches = useMemo(() => handSketches(hand.frame), [hand.frame]);
  if (sketches.length === 0) return null;
  return (
    <g className="wb-peer-sketch" data-ended={hand.endedAt !== undefined ? '' : undefined}>
      {sketches.map((sketch) => {
        const ink = elementInkColor(sketch, scheme);
        if (sketch.kind === 'ink' && sketch.brush !== undefined)
          return <BrushPaint key="ink" stroke={{ points: sketch.points, width: sketch.width, color: sketch.color, brush: sketch.brush }} scheme={scheme} edged={edged} />;
        if (sketch.kind === 'ink') {
          const edge = edged ? <path className="wb-line-edge" d={sketch.d} strokeWidth={(sketch.filled ? 0 : sketch.width) + 2 * LINE_EDGE} style={sketch.filled ? { fill: 'var(--wb-paper)' } : undefined} /> : null;
          return (
            <g key="ink">
              {edge}
              {sketch.filled ? <path d={sketch.d} style={{ fill: ink, stroke: 'none' }} /> : <path d={sketch.d} stroke={ink} strokeWidth={sketch.width} />}
            </g>
          );
        }
        const look = draftArrowLook({ x: sketch.x1, y: sketch.y1 }, { x: sketch.x2, y: sketch.y2 }, sketch.bow, undefined, sketch.bowAt);
        return (
          <g key="draft">
            {edged ? (
              <g className="wb-line-edge" strokeWidth={look.width + 2 * LINE_EDGE}>
                <path d={look.line} />
                {look.head !== undefined ? <path d={look.head} /> : null}
              </g>
            ) : null}
            <g stroke={ink} strokeWidth={look.width}>
              <path d={look.line} />
              {look.head !== undefined ? <path d={look.head} /> : null}
            </g>
          </g>
        );
      })}
    </g>
  );
});

/** The pen strokes and arrows being drawn by peers on the open page. */
export function PeerSketches() {
  const hands = usePeerGestures((state) => state.hands);
  const peers = useCollabPeers((state) => state.peers);
  const page = useBoard((state) => state.page);
  const scheme = useColorScheme();
  const edged = useBoard((state) => edgesLinesInHand(state.board.content.elements, scheme));
  const here = [...hands.values()].filter((hand) => {
    const peer = peers.get(hand.peer);
    return peer === undefined || (peer.page ?? FIRST_PAGE_ID) === page;
  });
  if (here.length === 0) return null;
  return (
    <>
      {here.map((hand) => (
        <PeerSketch key={hand.peer} hand={hand} scheme={scheme} edged={edged} />
      ))}
    </>
  );
}
