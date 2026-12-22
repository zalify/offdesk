/**
 * The stretch of the film being selected on the scene cards, and the one offered once the pointer lets go: to comment
 * on, or to loop. The offer lasts while the playhead rests where the selection left it.
 */

import { create } from 'zustand';
import { useComments, useRangeMark } from '../comments/comments.ts';
import { selectDuration, selectFps, selectParts, useFilm, type FilmState } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { sameMoment, type Stretch } from './stretch-math.ts';

interface StretchState {
  /** Under the pointer now. */
  selecting: Stretch | null;
  /** Selected, with its buttons over the cards. */
  offered: Stretch | null;
}

export const useStretch = create<StretchState>()(() => ({ selecting: null, offered: null }));

/** Where the playhead rests while the offer stands, and whether it has got there. */
let rests: readonly number[] = [];
let rested = false;

/** Offers a stretch; `at`: the moments the playhead may rest at meanwhile. */
export function offerStretch(span: Stretch, at: readonly number[]): void {
  rests = at;
  rested = false;
  useRangeMark.setState({ from: null });
  useStretch.setState({ selecting: null, offered: span });
  settle(usePlayback.getState().time);
}

export const dropOffer = (): void => {
  if (useStretch.getState().offered !== null) useStretch.setState({ offered: null });
};

function settle(time: number): void {
  const fps = selectFps(useFilm.getState());
  if (rests.some((at) => sameMoment(at, time, fps))) rested = true;
  else if (rested) dropOffer();
}

/** The film's length and its scenes' lengths: when these change, the stretch no longer means the same. */
const timing = (state: FilmState): string => [selectDuration(state), ...selectParts(state).map((part) => part.playDur)].join();

/** Takes the offer away once it no longer holds. */
export function startStretches(): () => void {
  const stops = [
    usePlayback.subscribe((state) => {
      if (useStretch.getState().offered === null) return;
      if (state.playing) dropOffer();
      else settle(state.time);
    }),
    useFilm.subscribe((state, previous) => {
      if (useStretch.getState().offered !== null && timing(state) !== timing(previous)) dropOffer();
    }),
    useRangeMark.subscribe((state) => {
      if (state.from !== null) dropOffer();
    }),
    useComments.subscribe((state, previous) => {
      if (state.draft !== null && state.draft !== previous.draft) dropOffer();
    }),
  ];
  return () => {
    for (const stop of stops) stop();
    useStretch.setState({ selecting: null, offered: null });
  };
}
