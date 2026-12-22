/**
 * Scenes the agent changed while the person was away get a mark on their card until the person looks at them. A
 * change counts while the agent works (not while it waits on the person) and for a while after it stops, or until the
 * person comes back to a hidden page. A film the agent builds from nothing marks nothing: every scene would be new.
 */

import { create } from 'zustand';
import type { ClockPart } from '@openartifactsai/motion-core';
import type { FilmEngine } from '../engine/film-engine.ts';
import { stillRevisions } from '../engine/still-revisions.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useWorking } from '../stores/working.ts';

/** How long after the agent stops (or after the person comes back to the page) its changes still count. */
export const AWAY_HOLD_MS = 30_000;

const NONE: ReadonlySet<string> = new Set();

export const useChangedScenes = create<{ marked: ReadonlySet<string> }>()(() => ({ marked: NONE }));

/**
 * The scenes of `after` that are new or whose text is not what it was: in `before`, or, for one that went away and
 * came back, when it went (`gone`). A scene that went away is not a change. Pure.
 */
export function changedSceneIds(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>, gone: ReadonlyMap<string, string> = new Map()): string[] {
  const out: string[] = [];
  for (const [id, text] of after) {
    const was = before.get(id) ?? gone.get(id);
    if (was !== text) out.push(id);
  }
  return out;
}

/** The scene a part shows: the scene it is cut from, for a piece. */
export const sceneOfPart = (part: Pick<ClockPart, 'key' | 'piece'> | undefined): string | null => part?.piece?.of ?? part?.key ?? null;

/** The scene under the playhead, which the person is looking at. */
function openScene(): string | null {
  const parts = useFilm.getState().clock?.parts ?? [];
  const t = usePlayback.getState().time;
  return sceneOfPart(parts.find((part) => t >= part.playStart && t < part.playStart + part.playDur) ?? parts.at(-1));
}

/** Tells whether the agent's changes count as made while the person was away. */
export function awayWatch(now: () => number, hidden: () => boolean): { away: () => boolean; look: () => void } {
  const working = (): boolean => {
    const state = useWorking.getState();
    return state.activity === 'working' && !state.waitsOnYou;
  };
  let wasWorking = working();
  let until = -Infinity;
  let heldWhileHidden = false;
  return {
    away: () => working() || now() < until,
    look: () => {
      const stopped = wasWorking && !working();
      wasWorking = working();
      if (stopped || (heldWhileHidden && !hidden())) {
        until = now() + AWAY_HOLD_MS;
        heldWhileHidden = hidden();
      } else if (hidden() && now() < until) heldWhileHidden = true;
    },
  };
}

function unmark(id: string | null): void {
  if (id === null) return;
  const { marked } = useChangedScenes.getState();
  if (!marked.has(id)) return;
  const next = new Set(marked);
  next.delete(id);
  useChangedScenes.setState({ marked: next });
}

/** Marks the scenes each new film changes while the person is away; a scene's mark goes when the playhead is on it. */
export function watchChangedScenes(engine: Pick<FilmEngine, 'onFilmLoad'>): () => void {
  const away = awayWatch(Date.now, () => document.visibilityState === 'hidden');
  let before: ReadonlyMap<string, string> | null = null;
  let gone = new Map<string, string>();
  // The film was empty when the agent started this turn: what it makes now is all new.
  let building = false;
  const stopWorking = useWorking.subscribe((state, was) => {
    if (state.activity !== was.activity || state.waitsOnYou !== was.waitsOnYou) away.look();
    if (state.activity !== 'working') building = false;
  });
  const onVisible = (): void => away.look();
  document.addEventListener('visibilitychange', onVisible);
  const stopLoads = engine.onFilmLoad(({ stageFilm }) => {
    const after = stillRevisions(stageFilm).scenes;
    const previous = before;
    before = after;
    if (previous === null) return;
    if (previous.size === 0 && after.size > 0) building = useWorking.getState().activity === 'working';
    const ids = building || useWorking.getState().readOnlyReason !== null || !away.away() ? [] : changedSceneIds(previous, after, gone);
    gone = new Map([...gone, ...[...previous].filter(([id]) => !after.has(id))]);
    for (const id of after.keys()) gone.delete(id);
    const open = openScene();
    const marked = ids.filter((id) => id !== open);
    const now = useChangedScenes.getState().marked;
    if (marked.some((id) => !now.has(id))) useChangedScenes.setState({ marked: new Set([...now, ...marked]) });
  });
  const stopOpen = usePlayback.subscribe((state, was) => {
    if (state.time !== was.time) unmark(openScene());
  });
  return () => {
    stopWorking();
    stopLoads();
    stopOpen();
    document.removeEventListener('visibilitychange', onVisible);
    useChangedScenes.setState({ marked: NONE });
  };
}
