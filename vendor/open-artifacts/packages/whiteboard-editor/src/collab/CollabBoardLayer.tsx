/**
 * Collaboration drawings in board units, inside the camera layer: the
 * agent's claim frames, other people's selections, the pen strokes and
 * arrows they are drawing (`PeerSketches`), the area being picked to ask
 * about, areas of comments, the marks of requests in flight and the area
 * the Ask panel is about.
 *
 * One SVG that never takes pointer events; strokes keep their screen width
 * at any zoom (`vector-effect: non-scaling-stroke`).
 */

import { TABLE_RADIUS } from '../export/look.ts';
import { CLAIM_FADE_MS, elementBounds, elementLayoutBox, shownTurn, unionBounds, type BoardElement, type Box, type ElementMeasures } from '@openartifactsai/whiteboard-core';
import { useTurn } from '../services/agent-turn.ts';
import { useAsk } from '../state/ask.ts';
import { useBoard } from '../state/board.ts';
import { useMeasures } from '../state/measures.ts';
import { useShownById } from '../state/shown.ts';
import { visibleAskMarks, type AskMark } from './ask-marks.ts';
import { isAskPending } from './ask-status.ts';
import { useAsks } from './asks.ts';
import { anchorPlace, isCommentDraft, useCommentDrag, useComments } from './comments.ts';
import { useClaimViews, useFading, useMyColor } from './hooks.ts';
import { peersOnPage, useCollabPeers } from './peers.ts';
import { PeerSketches } from './PeerSketches.tsx';
import { TurnMarks } from '../ui/TurnLayer.tsx';

/** Most elements of one peer's selection drawn. */
const MAX_PEER_RINGS = 60;

/** Most items a request's mark is fitted around (as many as a request names). */
const MAX_MARKED_ITEMS = 50;

/** Gap between an element and a peer's selection ring (board units). */
const RING_GAP = 4;

function Rect({ box, className, color, pad = 0, radius = 8, turn = 0 }: { box: Box; className: string; color?: string; pad?: number; radius?: number; turn?: number }) {
  return (
    <rect
      className={className}
      transform={turn === 0 ? undefined : `rotate(${turn} ${box.x + box.w / 2} ${box.y + box.h / 2})`}
      x={box.x - pad}
      y={box.y - pad}
      width={Math.max(0, box.w + 2 * pad)}
      height={Math.max(0, box.h + 2 * pad)}
      rx={radius}
      vectorEffect="non-scaling-stroke"
      style={color ? { stroke: color, fill: color } : undefined}
    />
  );
}

function boundsOf(ids: readonly string[], byId: ReadonlyMap<string, BoardElement>, measures: ElementMeasures, limit: number): Box[] {
  const boxes: Box[] = [];
  for (const id of ids.slice(0, limit)) {
    const element = byId.get(id);
    const box = element ? elementBounds(element, measures) : undefined;
    if (box) boxes.push(box);
  }
  return boxes;
}

/**
 * Claim frames, fading out when the agent lets go. The frames of claims asked
 * from this page stand still while the agent waits on the person, and fade as
 * soon as its turn ends.
 */
function ClaimFrames() {
  const claims = useFading(useClaimViews(), CLAIM_FADE_MS);
  const waits = useTurn((state) => state.turn.phase === 'waits');
  const over = useTurn((state) => state.turn.justEnded);
  return (
    <>
      {claims.map((claim) => (
        <g key={claim.key} className="wb-claim" data-leaving={claim.leaving || (claim.mine && over) ? '' : undefined} data-still={claim.mine && waits ? '' : undefined}>
          <Rect box={claim.frame} className="wb-claim-fill" color={claim.color} radius={12} />
          <Rect box={claim.frame} className="wb-claim-edge" color={claim.color} radius={12} />
        </g>
      ))}
    </>
  );
}

/** A ring around each element of a peer's selection, turned the way the element is drawn. */
function peerRings(ids: readonly string[], byId: ReadonlyMap<string, BoardElement>, measures: ElementMeasures): { id: string; box: Box; turn: number; radius: number | undefined }[] {
  return ids.slice(0, MAX_PEER_RINGS).flatMap((id) => {
    const element = byId.get(id);
    const box = element === undefined ? undefined : elementLayoutBox(element, measures);
    return box === undefined ? [] : [{ id, box, turn: shownTurn(element), radius: element?.type === 'table' ? TABLE_RADIUS + RING_GAP : undefined }];
  });
}

/** Other people's selections, in their colors (following what they drag, see `state/shown.ts`). */
function PeerSelections() {
  const peers = useCollabPeers((state) => state.peers);
  const page = useBoard((state) => state.page);
  const byId = useShownById();
  const measures = useMeasures((state) => state.measures);
  return (
    <>
      {peersOnPage(peers, page).map((peer) =>
        peerRings(peer.selection, byId, measures).map((ring) => (
          <Rect key={`${peer.id}:${ring.id}`} box={ring.box} turn={ring.turn} className="wb-peer-ring" color={peer.color} pad={RING_GAP} radius={ring.radius ?? 6} />
        )),
      )}
    </>
  );
}

/**
 * Marks of requests in flight, this page's and those others share, on their
 * area or selection, until the agent frames a claim there
 * (`ask-marks.ts`); and the area the Ask panel is about while it is open.
 */
function AskAreas() {
  const asks = useAsks((state) => state.asks);
  const peers = useCollabPeers((state) => state.peers);
  const panelOpen = useAsk((state) => state.open);
  const scope = useAsk((state) => state.scope);
  const byId = useShownById();
  const measures = useMeasures((state) => state.measures);
  const claims = useClaimViews();
  const myColor = useMyColor();
  const marks: AskMark[] = [];
  const mark = (key: string, claimKey: string, color: string, rect: Box | undefined, ids: readonly string[] | undefined): void => {
    const box = rect ?? (ids && ids.length > 0 ? unionBounds(boundsOf(ids, byId, measures, MAX_MARKED_ITEMS)) : undefined);
    const lone = rect === undefined && ids?.length === 1 ? byId.get(ids[0] ?? '') : undefined;
    if (box) marks.push({ key, claimKey, box, color, ...(lone?.type === 'table' ? { radius: TABLE_RADIUS } : {}) });
  };
  for (const ask of asks.values()) {
    if (!isAskPending(ask.status)) continue;
    if (ask.target.kind === 'area') mark(ask.key, ask.key, myColor, ask.target.rect, undefined);
    else if (ask.target.kind === 'selection') mark(ask.key, ask.key, myColor, undefined, ask.target.ids);
  }
  for (const peer of peers.values()) {
    for (const ask of peer.asks) if (isAskPending(ask.status)) mark(`${peer.id}:${ask.key}`, ask.key, peer.color, ask.rect, ask.ids);
  }
  const scopeArea = panelOpen && scope.kind === 'area' ? scope.rect : undefined;
  return (
    <>
      {visibleAskMarks(marks, claims).map((area) => (
        <Rect key={area.key} box={area.box} className="wb-ask-area" color={area.color} radius={area.radius ?? 8} />
      ))}
      {scopeArea ? <Rect box={scopeArea} className="wb-ask-area wb-ask-scope" color={myColor} radius={8} /> : null}
    </>
  );
}

/** The comment area being dragged, the area of the open comment, and in comment mode the element a click comments on. */
function CommentAreas() {
  const dragging = useCommentDrag((state) => state.dragging);
  const hover = useCommentDrag((state) => state.hover);
  const active = useComments((state) => state.active);
  const draft = useComments((state) => state.draft);
  const threads = useComments((state) => state.threads);
  const elements = useBoard((state) => state.board.content.elements);
  const measures = useMeasures((state) => state.measures);
  const thread = active ? threads.find((other) => other.id === active) : undefined;
  const activeRect = thread ? anchorPlace(thread.anchor, elements, measures)?.rect : undefined;
  const draftRect = draft && isCommentDraft(draft) && !draft.inked && 'w' in draft.at ? draft.at : undefined;
  const rect = dragging ?? draftRect ?? activeRect;
  // Nothing outlined under the pointer while a card or the composer is open (a click there only closes it).
  const outline = !dragging && draft === null && !active ? hover : null;
  return (
    <>
      {outline ? <Rect box={outline} className="wb-comment-hover" radius={2} /> : null}
      {rect ? <Rect box={rect} className="wb-comment-area" radius={4} /> : null}
    </>
  );
}

/** Collaboration drawings in board units (place inside the camera layer). */
export function CollabBoardLayer() {
  return (
    <svg className="wb-collab-board" aria-hidden="true" width="1" height="1" overflow="visible">
      <PeerSelections />
      <PeerSketches />
      <ClaimFrames />
      <TurnMarks />
      <AskAreas />
      <CommentAreas />
    </svg>
  );
}
