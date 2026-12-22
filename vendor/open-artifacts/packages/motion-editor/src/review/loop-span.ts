/**
 * Looping a stretch. With R's mark set, or a comment on a stretch open, Loop loops that stretch instead of the
 * whole film (its tooltip says which); the loop ends when the playhead leaves the stretch or the film is laid out
 * again, and Loop pressed while it runs turns looping off.
 */

import { create } from 'zustand';
import { announce } from '@openartifactsai/editor-kit';
import { leftLoopSpan, type LoopSpan } from '@openartifactsai/motion-core';
import { filmComments, useComments, useRangeMark } from '../comments/comments.ts';
import { play, seekTo, setLoop, setLoopSpan } from '../engine/actions.ts';
import { selectDuration, selectParts, useFilm, type FilmState } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { formatTenthsTime } from '../transport/time-format.ts';
import { spanToLoop } from './loop-pick.ts';
import * as words from './words.ts';

export const useLoopSpan = create<{ span: LoopSpan | null }>()(() => ({ span: null }));

const ends = (span: LoopSpan): [string, string] => [formatTenthsTime(span.from), formatTenthsTime(span.to)];

/** The stretch Loop would loop now, or null for the whole film. */
export function readyLoopSpan(): LoopSpan | null {
  const { threads, active } = useComments.getState();
  const thread = active === null ? undefined : threads.find((t) => t.id === active);
  const film = useFilm.getState();
  return spanToLoop({
    mark: useRangeMark.getState().from,
    now: usePlayback.getState().time,
    open: thread === undefined ? null : filmComments.anchorOf(thread),
    total: selectDuration(film),
    clock: film.clock,
  });
}

/** What Loop's tooltip and its More row say besides "Loop": the stretch it loops, or would. */
export function loopSpanTip(): string | undefined {
  const { span } = useLoopSpan.getState();
  if (span !== null) return words.loopingSpan(...ends(span));
  const ready = readyLoopSpan();
  return ready === null ? undefined : words.loopSpan(...ends(ready));
}

/** Loops `span`, moving the playhead into it first; plays when `andPlay`. */
export function startLoopSpan(span: LoopSpan, andPlay: boolean): void {
  if (leftLoopSpan(usePlayback.getState().time, span)) seekTo(span.from);
  if (leftLoopSpan(usePlayback.getState().time, span)) return;
  useLoopSpan.setState({ span });
  setLoopSpan(span);
  announce(words.loopingSpan(...ends(span)));
  if (andPlay) play();
}

function stopLoopSpan(say: boolean): void {
  const { span } = useLoopSpan.getState();
  if (span === null) return;
  useLoopSpan.setState({ span: null });
  setLoopSpan(null);
  if (say) announce(words.stoppedLooping(...ends(span)));
}

/** Loop's button and More row: ends a looped stretch, starts one when one is ready, or else turns looping on or off. */
export function toggleLoop(): void {
  if (useLoopSpan.getState().span !== null) {
    stopLoopSpan(false);
    setLoop(false);
    return;
  }
  const ready = readyLoopSpan();
  if (ready === null) {
    setLoop(!usePlayback.getState().loop);
    return;
  }
  useRangeMark.setState({ from: null });
  startLoopSpan(ready, false);
}

/** Loop's state as its button shows it: pressed, and the stretch it loops or would. */
export function useLoopButton(): { on: boolean; tip: string | undefined } {
  const loop = usePlayback((s) => s.loop);
  const span = useLoopSpan((s) => s.span);
  useRangeMark((s) => s.from);
  useComments((s) => s.active);
  useComments((s) => s.threads);
  const tip = usePlayback(() => loopSpanTip());
  return { on: loop || span !== null, tip };
}

/** The film's length and its scenes' lengths: when these change, a looped stretch no longer means the same. */
const timing = (state: FilmState): string => [selectDuration(state), ...selectParts(state).map((part) => part.playDur)].join();

/** Ends the loop when the playhead leaves the stretch or the film's timing changes. */
export function startLoopSpans(): () => void {
  const stops = [
    usePlayback.subscribe((state) => {
      const { span } = useLoopSpan.getState();
      if (span !== null && leftLoopSpan(state.time, span)) stopLoopSpan(true);
    }),
    useFilm.subscribe((state, previous) => {
      if (timing(state) !== timing(previous)) stopLoopSpan(true);
    }),
  ];
  return () => {
    for (const stop of stops) stop();
    stopLoopSpan(false);
  };
}
