/**
 * A sticker that carries its own picture (hand-drawn lines or pixels), as
 * an SVG on the die-cut rim every sticker has.
 *
 * It can play once: `arrive` draws it in (lines stroke by stroke, pixels row
 * by row) and then moves it; `move` only moves it. A pixel sticker with a
 * pose shows that frame while it moves. Nothing plays when people ask for
 * reduced motion.
 */

import { useEffect, useRef, useState } from 'react';
import { stickerDrawingKey, type StickerDrawing } from '@openartifactsai/whiteboard-core';
import { drawnStickerMove, markPathData, stickerPicture, type PictureMark } from '../lib/sticker-picture.ts';

/** How long a drawing takes to draw itself in, and to move, in ms. */
export const DRAW_IN_MS = 900;
export const MOVE_MS = 900;

function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Props of {@link DrawnSticker}. */
export interface DrawnStickerProps {
  drawing: StickerDrawing;
  /** Size in CSS pixels. */
  size: number;
  /** Plays once when set: draws in then moves, or only moves. A new `playKey` plays it again. */
  play?: 'arrive' | 'move' | undefined;
  playKey?: number;
  /** Moves while the pointer comes over it (the picker). */
  hoverMove?: boolean;
  /** It finished playing (or there was nothing to play). */
  onPlayed?: () => void;
  /** A sketch still being drawn: lines stay where the agent put them instead of filling the box. */
  sketch?: boolean;
  className?: string;
}

type Phase = 'still' | 'arrive' | 'move';

function Marks({ marks, arriving }: { marks: readonly PictureMark[]; arriving: boolean }) {
  const lines = marks.filter((mark) => mark.kind === 'line').length;
  let line = 0;
  return marks.map((mark, index) => {
    const d = markPathData(mark);
    if (mark.kind === 'line') {
      const order = line++;
      const style = arriving ? { animationDelay: `${Math.round((order / Math.max(1, lines)) * DRAW_IN_MS * 0.8)}ms` } : undefined;
      return <path key={index} d={d} fill="none" stroke={mark.color} strokeWidth={mark.width} strokeLinecap="round" strokeLinejoin="round" pathLength={1} data-ink="" style={style} />;
    }
    return <path key={index} d={d} fill={mark.color} data-fill="" />;
  });
}

/** Where the twinkles of a sparkle show, in the 100-unit box: x, y and arm length. */
const TWINKLES: readonly (readonly [number, number, number])[] = [
  [84, 14, 7],
  [12, 30, 5],
  [90, 62, 4],
];

/** Draws one drawn sticker. */
export function DrawnSticker({ drawing, size, play, playKey = 0, hoverMove = false, onPlayed, sketch = false, className }: DrawnStickerProps) {
  const picture = stickerPicture(drawing, stickerDrawingKey(drawing), !sketch);
  const [phase, setPhase] = useState<Phase>('still');
  const [hoverRound, setHoverRound] = useState(0);
  const played = useRef(onPlayed);
  played.current = onPlayed;
  const move = drawnStickerMove(drawing);

  useEffect(() => {
    if (play === undefined) return undefined;
    if (reducedMotion()) {
      played.current?.();
      return undefined;
    }
    const timers: ReturnType<typeof setTimeout>[] = [];
    const moveThen = (): void => {
      setPhase('move');
      timers.push(
        setTimeout(() => {
          setPhase('still');
          played.current?.();
        }, MOVE_MS),
      );
    };
    if (play === 'arrive') {
      setPhase('arrive');
      timers.push(setTimeout(moveThen, DRAW_IN_MS));
    } else moveThen();
    return () => timers.forEach(clearTimeout);
  }, [play, playKey]);

  useEffect(() => {
    if (hoverRound === 0 || phase !== 'still') return undefined;
    setPhase('move');
    const timer = setTimeout(() => setPhase('still'), MOVE_MS);
    return () => clearTimeout(timer);
    // A new hover round starts one move; the phase it sets must not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hoverRound]);

  const hover = hoverMove ? { onPointerEnter: () => !reducedMotion() && setHoverRound((round) => round + 1) } : {};
  const arriving = phase === 'arrive';
  return (
    <span
      className={`wb-sticker-art wb-sticker-drawn ${className ?? ''}`}
      style={{ fontSize: size, width: size, height: size }}
      aria-hidden="true"
      data-kind={picture.kind}
      data-phase={phase}
      data-move={move}
      {...hover}
    >
      <svg viewBox="0 0 100 100" shapeRendering={picture.kind === 'pixels' ? 'crispEdges' : undefined}>
        <g className="wb-drawn-frame">
          <Marks marks={picture.marks} arriving={arriving} />
        </g>
        {picture.pose ? (
          <g className="wb-drawn-pose">
            <Marks marks={picture.pose} arriving={false} />
          </g>
        ) : null}
        {move === 'sparkle' && phase === 'move' ? (
          <g className="wb-drawn-twinkles">
            {TWINKLES.map(([x, y, r], i) => (
              <path key={i} d={`M${x} ${y - r}V${y + r}M${x - r} ${y}H${x + r}`} style={{ transformOrigin: `${x}px ${y}px`, animationDelay: `${i * 140}ms` }} />
            ))}
          </g>
        ) : null}
      </svg>
    </span>
  );
}
