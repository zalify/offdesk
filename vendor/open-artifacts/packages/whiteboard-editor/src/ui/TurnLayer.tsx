/**
 * The agent's turn as the board shows it (see `services/agent-turn.ts`):
 * a frame round each item it changed, its cursor at the item it is at with
 * its name (or what it is doing), and once the turn ends the line saying
 * what it did.
 */

import type { ReactNode } from 'react';
import { elementBounds, placementRectsOverlap, type Box } from '@openartifactsai/whiteboard-core';
import { workingLabel } from '../collab/empty-tips.ts';
import { useClaimViews } from '../collab/hooks.ts';
import { boardToScreen } from '../lib/camera.ts';
import { TURN_WORDS } from '../lib/agent-turn.ts';
import { cursorSize, turnCursorSpot } from '../lib/turn-cursor.ts';
import { useAgent } from '../services/agent.ts';
import { useTurn } from '../services/agent-turn.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { useMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { Card } from './chrome.tsx';

/** Gap between an item and its frame, screen px. */
const MARK_GAP = 4;

/** Frames round the items the agent changed this turn (board units, inside the board's SVG). */
export function TurnMarks(): ReactNode {
  const { phase, marks } = useTurn((state) => state.turn);
  const byId = useBoard((state) => state.byId);
  const measures = useMeasures((state) => state.measures);
  const selected = useSelection((state) => state.ids);
  const zoom = useCamera((state) => state.camera.zoom);
  if (phase === 'rest' || marks.length === 0) return null;
  const pad = MARK_GAP / zoom;
  return (
    <g className="wb-turn-marks" data-out={phase === 'fading' ? '' : undefined}>
      {marks.map((id) => {
        const element = byId.get(id);
        const box = element === undefined || selected.includes(id) ? undefined : elementBounds(element, measures);
        if (box === undefined) return null;
        return <rect key={id} className="wb-turn-mark" x={box.x - pad} y={box.y - pad} width={box.w + 2 * pad} height={box.h + 2 * pad} rx={6 / zoom} vectorEffect="non-scaling-stroke" />;
      })}
    </g>
  );
}

function CursorArrow(): ReactNode {
  return (
    <svg className="wb-cursor-arrow" width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <path d="M2 1.5 L15.5 8.2 L9.3 9.6 L6.4 15.8 Z" fill="var(--wb-agent)" stroke="white" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * The agent's cursor while it works: at the item it is at, else its claim,
 * else the last item it changed, placed clear of the other items (see
 * `lib/turn-cursor.ts`). Waiting on the person with nothing in view, it rests
 * in an open spot of the view. Not while the empty board shows the agent at
 * work.
 */
export function TurnCursor(): ReactNode {
  const { phase, marks, at } = useTurn((state) => state.turn);
  const name = useAgent((state) => state.name);
  const byId = useBoard((state) => state.byId);
  const elements = useBoard((state) => state.board.content.elements);
  const measures = useMeasures((state) => state.measures);
  const camera = useCamera((state) => state.camera);
  const width = useCamera((state) => state.width);
  const height = useCamera((state) => state.height);
  const insets = useCamera((state) => state.insets);
  const claims = useClaimViews();
  if (phase === 'rest' || elements.length === 0) return null;
  const view = { x: camera.x, y: camera.y, zoom: camera.zoom, width, height, top: insets.top, bottom: insets.bottom };
  const shown: Box = { x: view.x, y: view.y + view.top / view.zoom, w: width / view.zoom, h: (height - view.top - view.bottom) / view.zoom };
  const claim = claims.at(-1)?.frame;
  const id = at ?? (claim === undefined ? marks.at(-1) : undefined);
  const element = id === undefined ? undefined : byId.get(id);
  const itemBox = element === undefined ? undefined : elementBounds(element, measures);
  const target = itemBox ?? claim;
  const inView = target !== undefined && placementRectsOverlap(target, shown, 0);
  const free = phase === 'waits' && !inView;
  if (!inView && !free) return null;
  const bare = free || (itemBox === undefined && claim !== undefined);
  const words = phase === 'waits' ? TURN_WORDS.waiting : bare ? workingLabel(name) : name.trim() || 'Agent';
  const others = free || bare || element === undefined ? elements : elements.filter((each) => each.id !== element.id);
  const obstacles = others.flatMap((each) => {
    if (each.type === 'container' || each.type === 'arrow') return [];
    const box = elementBounds(each, measures);
    return box === undefined ? [] : [box];
  });
  const spot = turnCursorSpot(target, free ? 'free' : bare ? 'ground' : 'item', cursorSize([...words].length), obstacles, view);
  if (spot === undefined) return null;
  const tip = boardToScreen(camera, spot);
  return (
    <div aria-hidden="true" className="wb-turn-cursor wb-cursor" data-out={phase === 'fading' ? '' : undefined} style={{ transform: `translate(${tip.x}px, ${tip.y}px)` }}>
      <CursorArrow />
      <span className="wb-cursor-name" style={{ ['--wb-peer' as string]: 'var(--wb-agent)' }}>
        <span className={phase === 'working' && bare ? 'wb-shimmer' : undefined}>{words}</span>
      </span>
    </div>
  );
}

/** "The agent added 3 items": shown for a while once a turn ends (screen readers hear it when it shows). */
export function TurnDone(): ReactNode {
  const done = useTurn((state) => state.done);
  if (done === undefined) return null;
  return (
    <Card aria-hidden="true" className="wb-done" data-wb-done="">
      <span>{done}</span>
    </Card>
  );
}
