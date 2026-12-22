/**
 * The speed the film plays at here: the film's own (its `speed`), unless the viewer picked another under More,
 * Playback speed. The pick lasts for the tab and only while the film keeps the speed of its own it was made under.
 */

import { create } from 'zustand';
import { announce } from '@openartifactsai/editor-kit';
import { fasterRate, keptSpeed, speedKey, speedText } from '@openartifactsai/motion-core';
import { setRate } from '../engine/actions.ts';
import { useFilm, type FilmState } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';

const KEY = 'motion-speed';

function readKept(): string | null {
  try {
    return globalThis.sessionStorage?.getItem(KEY) ?? null;
  } catch {
    return null;
  }
}

/** `fast`: the speed L stepped up to, until the film next stops. */
export const useSpeedChoice = create<{ kept: string | null; fast: number | null }>()(() => ({ kept: readKept(), fast: null }));

export const selectOwnSpeed = (state: FilmState): number => state.meta?.speed ?? 1;

export function chooseSpeed(speed: number): void {
  const kept = speedKey(speed, selectOwnSpeed(useFilm.getState()));
  useSpeedChoice.setState({ kept, fast: null });
  try {
    globalThis.sessionStorage?.setItem(KEY, kept);
  } catch {
    // Storage off: the pick lasts until the page reloads.
  }
}

/** The speed to play at now. */
export const currentSpeed = (): number => useSpeedChoice.getState().fast ?? keptSpeed(useSpeedChoice.getState().kept, selectOwnSpeed(useFilm.getState()));

export function useCurrentSpeed(): number {
  const own = useFilm(selectOwnSpeed);
  const kept = useSpeedChoice((s) => s.kept);
  const fast = useSpeedChoice((s) => s.fast);
  return fast ?? keptSpeed(kept, own);
}

/** L while the film plays: the next of 1×, 1.5× and 2×, said aloud; back to the speed picked once it stops. */
export function playFaster(): void {
  const next = fasterRate(currentSpeed());
  if (next === null) return;
  useSpeedChoice.setState({ fast: next });
  announce(speedText(next));
}

/** Keeps the playback at the speed to play at, through new films and new engines. */
export function startSpeed(): () => void {
  const apply = (): void => {
    if (useSpeedChoice.getState().fast !== null && !usePlayback.getState().playing) useSpeedChoice.setState({ fast: null });
    const speed = currentSpeed();
    if (usePlayback.getState().rate !== speed) setRate(speed);
  };
  const stops = [useFilm.subscribe(apply), useSpeedChoice.subscribe(apply), usePlayback.subscribe(apply)];
  apply();
  return () => {
    for (const stop of stops) stop();
  };
}
