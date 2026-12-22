/** The looks sketched before the film, while there are any: read from the film, shown over the stage until one is picked. */

import { create } from 'zustand';
import { lookPickRequest, lookPickWords, readFirstLooks, type FirstLooks } from '@openartifactsai/motion-core';
import { sendAgentRequest } from '../agent/send.ts';
import { useFilm } from '../stores/film.ts';
import { useWorking } from '../stores/working.ts';
import { useVersions } from '../versions/store.ts';
import { closeShown, firstShown, looksVisible, nextShown, type LooksShown } from './shown.ts';

interface LooksState {
  looks: FirstLooks | null;
  shown: LooksShown | null;
  /** The look asked for, until the agent takes it up. */
  picked: number | null;
}

export const useLooks = create<LooksState>()(() => ({ looks: null, shown: null, picked: null }));

export const useLooksVisible = (): boolean => useLooks((state) => state.shown !== null && looksVisible(state.shown));

export function closeLooks(): void {
  useLooks.setState((state) => (state.shown === null ? state : { shown: closeShown(state.shown) }));
}

/** Asks the agent to make the film from look `n` (from 1). */
export async function pickLook(n: number): Promise<void> {
  useLooks.setState({ picked: n });
  const outcome = await sendAgentRequest(lookPickRequest(n), { say: lookPickWords(n) });
  if (outcome !== 'sent') useLooks.setState({ picked: null });
}

function update(): void {
  const film = useFilm.getState().film;
  if (film === null) return;
  const looks = readFirstLooks(film.sketches);
  const text = looks === null ? null : JSON.stringify(looks);
  const made = film.script.trim() !== '' || useVersions.getState().versions.records.length > 0;
  const working = useWorking.getState();
  const turn = working.activity === 'working' && !working.waitsOnYou;
  useLooks.setState((state) => {
    const input = { text, made, turn };
    const shown = state.shown === null ? firstShown(input) : nextShown(state.shown, input);
    const endedTurn = state.shown?.turn === true && !turn;
    return {
      looks: state.looks !== null && text === (state.shown?.text ?? null) ? state.looks : looks,
      shown,
      picked: made || endedTurn ? null : state.picked,
    };
  });
}

/** Follows the film, its versions and the agent; returns a stop function. */
export function installFirstLooks(): () => void {
  update();
  const stops = [useFilm.subscribe(update), useVersions.subscribe(update), useWorking.subscribe(update)];
  return () => {
    for (const stop of stops) stop();
    useLooks.setState({ looks: null, shown: null, picked: null });
  };
}
