/**
 * The starters on an empty page: "Start your board" with four cards. A press
 * sends the agent that kind of request at once; the cards step aside, and the
 * chosen kind's sketch stays at the top of the page until the person clicks
 * or types, or the board fills.
 */

import { useCallback, useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactElement } from 'react';
import { moveAmongCards } from '@openartifactsai/editor-kit';
import { blockColorHex } from '@openartifactsai/whiteboard-core';
import { toast } from '@openartifactsai/ui';
import {
  SKETCH_H,
  SKETCH_TOP_PX,
  SKETCH_W,
  START_HEADING,
  START_LINE,
  START_UNSENT,
  STARTER_LEAVE_MS,
  STARTER_TALL_PX,
  STARTER_WIDE_PX,
  shownStarters,
  sketchWidth,
  starterSketch,
  startersOffered,
  type BoardStarter,
  type BoardStarterId,
  type SketchPart,
  type SketchTone,
} from '../lib/board-starters.ts';
import { sendToAgent, useAgent } from '../services/agent.ts';
import { maybeSession } from '../services/session.ts';
import { useBoard } from '../state/board.ts';
import { useTool } from '../state/tool.ts';
import { useLingering, useMediaQuery } from '../ui/hooks.ts';
import { useCollabPeers } from './peers.ts';

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

function subscribeResize(listener: () => void): () => void {
  window.addEventListener('resize', listener);
  return () => window.removeEventListener('resize', listener);
}

function useWindowSize(): { w: number; h: number } {
  const w = useSyncExternalStore(subscribeResize, () => window.innerWidth, () => 0);
  const h = useSyncExternalStore(subscribeResize, () => window.innerHeight, () => 0);
  return { w, h };
}

function toneFill(tone: SketchTone): string {
  return tone === 'gray' ? 'var(--wb-start-gray)' : blockColorHex(tone);
}

/** A sketch's parts as SVG, each numbered for its turn to appear. */
function SketchParts({ parts, line }: { parts: readonly SketchPart[]; line: number }): ReactElement {
  return (
    <>
      {parts.map((part, i) => {
        const style = { '--i': i } as CSSProperties;
        if (part.kind === 'line') {
          return <polyline key={i} className="wb-start-line" points={part.points.map((p) => p.join(',')).join(' ')} pathLength={1} strokeWidth={line} style={style} />;
        }
        if (part.kind === 'diamond') {
          const { x, y, w, h } = part;
          return <polygon key={i} className="wb-start-box" points={`${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}`} fill={toneFill(part.tone)} style={style} />;
        }
        return <rect key={i} className="wb-start-box" x={part.x} y={part.y} width={part.w} height={part.h} rx={part.round} fill={toneFill(part.tone)} style={style} />;
      })}
    </>
  );
}

/** A card's picture: its kind's sketch in small. */
function StarterArt({ id }: { id: BoardStarterId }): ReactElement {
  return (
    <svg className="wb-start-art" viewBox={`-30 -30 ${SKETCH_W + 60} ${SKETCH_H + 60}`} aria-hidden="true">
      <SketchParts parts={starterSketch(id)} line={14} />
    </svg>
  );
}

/** Whether the starters belong on the page now. */
function useStartersOffered(): boolean {
  const agent = useAgent();
  const blank = useBoard((state) => state.status === 'ready' && state.board.content.elements.length === 0);
  const claimed = useBoard((state) => (state.board.content.claimed?.length ?? 0) > 0);
  const tool = useTool((state) => state.tool);
  const company = useCollabPeers((state) => state.peers.size > 0);
  const session = maybeSession();
  return startersOffered({
    owner: session?.viewer.role === 'owner',
    canEdit: session?.canEdit ?? false,
    agent,
    blank,
    company,
    occupied: claimed || tool !== 'select',
  });
}

/** True once the person clicks or presses a key that is not a modifier, while `on`. */
function useDismissal(on: boolean, dismiss: () => void): void {
  useEffect(() => {
    if (!on) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.repeat || ['Shift', 'Control', 'Alt', 'Meta', 'Tab'].includes(event.key)) return;
      dismiss();
    };
    window.addEventListener('pointerdown', dismiss, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', dismiss, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [on, dismiss]);
}

/** The starters and, once one is picked, its sketch. Both leave the page together with the empty board. */
export function StartBoard({ onUp }: { onUp: (up: boolean) => void }): ReactElement | null {
  const offered = useStartersOffered();
  const { w, h } = useWindowSize();
  const roomy = w >= STARTER_WIDE_PX && h >= STARTER_TALL_PX;
  const quiet = useMediaQuery(REDUCED_MOTION);
  const [picked, setPicked] = useState<BoardStarterId>();
  const [shown, setShown] = useState<BoardStarterId>();
  if (picked !== undefined && picked !== shown) setShown(picked);
  const working = useAgent((state) => state.busy);
  const filled = useBoard((state) => state.board.content.elements.length > 0);
  const up = offered && picked === undefined;
  const cardsKept = useLingering(up, STARTER_LEAVE_MS);
  const sketchKept = useLingering(picked !== undefined, STARTER_LEAVE_MS);
  useEffect(() => onUp(up), [up, onUp]);
  useEffect(() => {
    if (filled) setPicked(undefined);
  }, [filled]);
  const drop = useCallback(() => setPicked(undefined), []);
  useDismissal(picked !== undefined, drop);
  const press = (starter: BoardStarter): void => {
    setPicked(starter.id);
    void sendToAgent({ text: starter.request, title: starter.label, context: { action: 'start', starter: starter.id } }).then((sent) => {
      if (sent.status !== 'failed') return;
      setPicked(undefined);
      toast.add({ title: START_UNSENT() });
    });
  };
  const width = sketchWidth(w, h);
  const starters = shownStarters(true);
  return (
    <>
      {sketchKept && shown !== undefined ? (
        <div
          aria-hidden="true"
          className="wb-start-sketch"
          data-wb-sketch={shown}
          data-out={picked === undefined ? '' : undefined}
          data-quiet={quiet ? '' : undefined}
          data-working={working ? '' : undefined}
          style={{ top: SKETCH_TOP_PX, width, height: (width * SKETCH_H) / SKETCH_W }}
        >
          <svg viewBox={`-40 -40 ${SKETCH_W + 80} ${SKETCH_H + 80}`}>
            <SketchParts parts={starterSketch(shown)} line={2} />
          </svg>
        </div>
      ) : null}
      {cardsKept ? (
        <div className="wb-start" data-up={up ? '' : undefined} data-quiet={quiet ? '' : undefined} data-roomy={roomy ? '' : undefined} data-uncommentable="" inert={!up}>
          <div className="wb-start-offer">
            <h2 className="wb-start-heading">{START_HEADING()}</h2>
            <p id="wb-start-line" className="wb-start-line-text">{START_LINE()}</p>
            <div role="group" aria-labelledby="wb-start-line" className="wb-start-row" onKeyDown={moveAmongCards}>
              {starters.map((starter, i) => (
                <button key={starter.id} type="button" className="wb-start-card" data-wb-starter={starter.id} {...(i === 0 ? { 'data-first-step': '' } : {})} onClick={() => press(starter)}>
                  <span className="wb-start-face">
                    <StarterArt id={starter.id} />
                  </span>
                  <span className="wb-start-name">{starter.name()}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
