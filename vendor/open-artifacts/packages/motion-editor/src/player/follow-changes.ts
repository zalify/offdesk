/**
 * Goes where the agent changes the film: during its turn, until the person does anything, a change to the film's
 * modules takes the playhead into the scene changed and, once that scene's words are read, rests it where the words
 * the change brought in are on screen. Nothing moves while the film plays.
 */

import { useEffect } from 'react';
import { joinSplitModules } from '@openartifactsai/motion-core';
import { commenting } from '../comments/comments.ts';
import { filmEngine } from '../engine/engine-context.ts';
import { partKey, textParts } from '../reading/film-text.ts';
import { useFilmText } from '../reading/reader.ts';
import { selectDuration, useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useWorking } from '../stores/working.ts';
import { REST_FRACTION, changedScenes, mentionedNewly, sceneToShow, wordsRestTime } from './follow-change.ts';

/** How long after going to a scene its words are waited for. */
const WORDS_WAIT_MS = 10_000;
/** What a person does that ends the following. */
const PERSON_ACTS = ['pointerdown', 'keydown', 'wheel', 'touchmove', 'drop'] as const;

const modulesNow = (): Map<string, string> => new Map(joinSplitModules(useFilm.getState().film?.modules ?? []).map((module) => [module.name, module.text]));

/** Where scene `id` plays, as the reading names its stretches. */
function sceneStretch(id: string): { key: string; from: number; to: number } | null {
  const state = useFilm.getState();
  const parts = textParts(state.clock?.parts ?? [], selectDuration(state));
  const index = parts.findIndex((part) => part.key === id);
  const part = parts[index];
  return part === undefined ? null : { key: partKey(part, index), from: part.from, to: part.to };
}

const stillToRest = (): boolean => useFilm.getState().stage === 'ready' && !usePlayback.getState().playing && !commenting() && useWorking.getState().available;

export function useFollowChanges(): void {
  useEffect(() => {
    let armed = false;
    let modules = modulesNow();
    let waiting: { id: string; before: Map<string, string>; after: Map<string, string>; until: number } | null = null;
    let wasWorking = useWorking.getState().activity === 'working';

    const disarm = (): void => {
      armed = false;
      waiting = null;
    };
    const rest = (at: number): void => {
      if (stillToRest()) filmEngine()?.playback.seek(at);
    };
    const restOnWords = (): void => {
      if (waiting === null) return;
      if (Date.now() > waiting.until) {
        waiting = null;
        return;
      }
      const stretch = sceneStretch(waiting.id);
      const lines = stretch === null ? undefined : useFilmText.getState().read.get(stretch.key);
      if (stretch === null || lines == null) return;
      const timed = lines.flatMap((line) => (line.from === undefined || line.to === undefined ? [] : [{ text: line.text, from: line.from, to: line.to }]));
      const { before, after } = waiting;
      waiting = null;
      const brought = timed.filter((line) => mentionedNewly(before, after, line.text));
      const at = wordsRestTime(brought.length > 0 ? brought : timed, usePlayback.getState().time);
      if (at !== null) rest(at);
    };
    const filmChanged = (): void => {
      const now = modulesNow();
      const before = modules;
      const changed = before.size !== now.size || [...now].some(([name, text]) => before.get(name) !== text);
      if (!changed) return;
      modules = now;
      if (!armed) return;
      const time = usePlayback.getState().time;
      const shown = (id: string): boolean => {
        const stretch = sceneStretch(id);
        return stretch !== null && time >= stretch.from && time < stretch.to;
      };
      const id = sceneToShow(changedScenes(before, now), before, shown);
      if (id === undefined) return;
      const stretch = sceneStretch(id);
      if (stretch !== null && !shown(id)) rest(stretch.from + (stretch.to - stretch.from) * REST_FRACTION);
      waiting = { id, before, after: now, until: Date.now() + WORDS_WAIT_MS };
      restOnWords();
    };
    const workingChanged = (): void => {
      const working = useWorking.getState().activity === 'working';
      if (working && !wasWorking) armed = true;
      if (!working && wasWorking) disarm();
      wasWorking = working;
    };
    const acted = (event: Event): void => {
      if (event.isTrusted) disarm();
    };
    for (const type of PERSON_ACTS) window.addEventListener(type, acted, { capture: true, passive: true });
    const stops = [useFilm.subscribe(filmChanged), useWorking.subscribe(workingChanged), useFilmText.subscribe(restOnWords)];
    return () => {
      for (const type of PERSON_ACTS) window.removeEventListener(type, acted, true);
      for (const stop of stops) stop();
    };
  }, []);
}
