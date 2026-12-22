/** The selected stretch over the scene cards: its bar, and once the pointer lets go, the buttons that comment on it or loop it. */

import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { MessageCircle, Repeat } from 'lucide-react';
import { longEnoughToLoop, makeRangeCommentAnchor, playSeconds } from '@openartifactsai/motion-core';
import { Button, cn } from '@openartifactsai/ui';
import { anchorSpan } from '../comments/anchor-place.ts';
import { draftComment, useComments, useRangeMark } from '../comments/comments.ts';
import * as commentWords from '../comments/words.ts';
import { startLoopSpan } from '../review/loop-span.ts';
import * as reviewWords from '../review/words.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { formatTenthsTime } from '../transport/time-format.ts';
import * as transportWords from '../transport/words.ts';
import { dropOffer, useStretch } from './stretch.ts';
import { keepWithin, stretchBetween, type Stretch } from './stretch-math.ts';

/** `0:16.2–0:17.9`. */
export const stretchTimes = (span: Stretch): string => `${formatTenthsTime(span.from)}–${formatTenthsTime(span.to)}`;

/** The stretch on show: being selected, offered, being written about, or marked with R up to the playhead. */
function useStretchShown(): Stretch | null {
  const selecting = useStretch((s) => s.selecting);
  const offered = useStretch((s) => s.offered);
  const draft = useComments((s) => s.draft ?? s.parked?.anchor ?? null);
  const clock = useFilm((s) => s.clock);
  const from = useRangeMark((s) => s.from);
  // Only a marked stretch follows the playhead.
  const now = usePlayback((s) => (from === null ? 0 : s.time));
  if (selecting !== null || offered !== null) return selecting ?? offered;
  if (draft !== null && draft.kind === 'range') return anchorSpan(draft, clock);
  return from === null ? null : stretchBetween(from, now);
}

/** `top`: where the bar goes in the room above the cards, level with those of the comments' stretches. */
export function StretchBar({ total, top }: { total: number; top: number }): ReactElement | null {
  const span = useStretchShown();
  if (span === null || total <= 0) return null;
  const at = (t: number): number => (Math.min(Math.max(t, 0), total) / total) * 100;
  return (
    <div
      aria-hidden="true"
      data-stretch=""
      className="pointer-events-none absolute z-[9] h-1 min-w-1 rounded-full bg-chrome-accent/40 shadow-[0_0_0_1px_var(--vid-played)]"
      style={{ top, left: `${at(span.from)}%`, width: `${at(span.to) - at(span.from)}%` }}
    />
  );
}

/** Puts the focus on Play when the button that had it has gone. */
function focusPlayLater(): void {
  requestAnimationFrame(() => {
    if (!document.hasFocus() || (document.activeElement !== null && document.activeElement !== document.body)) return;
    document.querySelector<HTMLElement>(`button[aria-label="${CSS.escape(transportWords.PLAY)}"], button[aria-label="${CSS.escape(transportWords.PAUSE)}"]`)?.focus();
  });
}

/**
 * The offer: over everything above the cards, at the stretch's middle, within the part of the timeline in view. `x`
 * gives a moment's place in that part.
 */
export function StretchOffer({ x, seen, onClose }: { x: (t: number) => number; seen: number; onClose: () => void }): ReactElement | null {
  const span = useStretch((s) => s.offered);
  return span === null ? null : <Offer key={`${span.from}-${span.to}`} span={span} x={x} seen={seen} onClose={onClose} />;
}

function Offer({ span, x, seen, onClose }: { span: Stretch; x: (t: number) => number; seen: number; onClose: () => void }): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const comment = useRef<HTMLButtonElement>(null);
  const [half, setHalf] = useState(0);
  // The pointer made the offer, so its focus shows only once a key is pressed.
  const [keyed, setKeyed] = useState(false);
  useLayoutEffect(() => setHalf((box.current?.offsetWidth ?? 0) / 2), []);
  useEffect(() => {
    if (document.hasFocus()) comment.current?.focus({ preventScroll: true });
    const press = (event: PointerEvent): void => {
      if (!(event.target instanceof Node) || box.current?.contains(event.target) !== true) dropOffer();
    };
    document.addEventListener('pointerdown', press, true);
    return () => document.removeEventListener('pointerdown', press, true);
  }, []);
  const write = (): void => {
    const anchor = makeRangeCommentAnchor(playSeconds(span.from), playSeconds(span.to), useFilm.getState().clock);
    dropOffer();
    if (anchor !== null) draftComment(anchor);
  };
  const loop = (): void => {
    dropOffer();
    startLoopSpan(span, true);
    focusPlayLater();
  };
  const button = cn('font-normal tabular-nums', !keyed && 'focus-visible:outline-none');
  return (
    <div
      ref={box}
      data-stretch-offer=""
      className="absolute bottom-full z-40 mb-1.5 flex -translate-x-1/2 gap-0.5 rounded-lg bg-chrome p-0.5"
      style={{ left: keepWithin(x((span.from + span.to) / 2), half, seen) }}
      onKeyDown={(event) => {
        setKeyed(true);
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        dropOffer();
        onClose();
      }}
    >
      <Button ref={comment} variant="soft" className={button} icon={<MessageCircle className="size-4" aria-hidden="true" />} onClick={write}>
        {commentWords.commentOn(stretchTimes(span))}
      </Button>
      {longEnoughToLoop(span) ? (
        <Button variant="soft" className={button} icon={<Repeat className="size-4" aria-hidden="true" />} aria-label={reviewWords.loopSpan(formatTenthsTime(span.from), formatTenthsTime(span.to))} onClick={loop}>
          {transportWords.LOOP}
        </Button>
      ) : null}
    </div>
  );
}
