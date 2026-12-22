/**
 * The player follows the agent's build: each time the agent starts working it follows again, and while it follows, a
 * scene that moves on is played from the start of what is newly made, resting before the next scene not made yet.
 * Once the person plays, pauses or moves the playhead it stops following until the agent's next turn. When a turn
 * that made something ends, a player that still follows plays the film from the start.
 */

import { useEffect } from 'react';
import { commenting, useComments } from '../comments/comments.ts';
import { onPlaybackMoved } from '../engine/actions.ts';
import { filmEngine } from '../engine/engine-context.ts';
import { selectDuration, useFilm, type FilmState } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useWorking } from '../stores/working.ts';
import { firstRaised, moveForBuilds, reachedStop, sameBuilds, stopFor, type AutoplayMove, type SceneBuild } from './autoplay-plan.ts';

const reduceMotion = (): boolean => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

/** The film's scenes as they play, with how far along each is; `null` before the stage is ready. */
export function sceneBuilds(state: FilmState): SceneBuild[] | null {
  const reports = state.meta?.scenes;
  const parts = state.clock?.parts;
  if (state.stage !== 'ready' || reports == null || parts === undefined) return null;
  const states = new Map(reports.map((report) => [report.id, report.state]));
  return parts.flatMap((part) => {
    const state = part.key === null ? undefined : states.get(part.key);
    return part.key === null || state === undefined ? [] : [{ id: part.key, state, start: part.playStart }];
  });
}

const followingAllowed = (): boolean => useWorking.getState().available && !commenting() && useFilm.getState().stage === 'ready';

export function useAutoplay(): void {
  useEffect(() => {
    let following = true;
    let playingOwn = false;
    let stop: number | null = null;
    let madeThisTurn = false;
    let replay = false;
    let last: SceneBuild[] | null = null;
    let live = isLive();
    let wasWorking = useWorking.getState().activity === 'working';

    const touch = (): void => {
      following = false;
      playingOwn = false;
      replay = false;
      stop = null;
    };
    const run = (move: AutoplayMove): void => {
      const engine = filmEngine();
      if (engine === null) return;
      switch (move.kind) {
        case 'none':
          return;
        case 'stop-at':
          stop = move.stop;
          return;
        case 'rest':
          stop = null;
          playingOwn = false;
          engine.playback.pause();
          engine.playback.seek(move.at);
          return;
        case 'play':
          stop = move.stop;
          playingOwn = true;
          engine.playback.seek(move.from);
          engine.playback.play();
          return;
        default: {
          const never: never = move;
          return never;
        }
      }
    };
    const replayIfDue = (): void => {
      if (!replay || !following || !followingAllowed() || usePlayback.getState().playing) return;
      replay = false;
      if (reduceMotion()) return;
      const builds = sceneBuilds(useFilm.getState()) ?? [];
      run({ kind: 'play', from: 0, stop: stopFor(builds, 0) });
    };
    const filmChanged = (state: FilmState): void => {
      const builds = sceneBuilds(state);
      if (builds === null) return;
      const before = last;
      if (before !== null && sameBuilds(before, builds)) return;
      last = builds;
      if (before === null || !following || !followingAllowed()) return;
      const playback = usePlayback.getState();
      const move = moveForBuilds({
        before,
        after: builds,
        duration: selectDuration(state),
        fps: state.meta?.fps ?? 30,
        time: playback.time,
        playing: playback.playing,
        playingOwn: playingOwn && playback.playing,
        reduceMotion: reduceMotion(),
      });
      if (firstRaised(before, builds) >= 0) madeThisTurn = true;
      run(move);
    };
    const playbackChanged = (): void => {
      const { time, playing } = usePlayback.getState();
      if (!playing) playingOwn = false;
      if (following && reachedStop(stop, time)) {
        const fps = useFilm.getState().meta?.fps ?? 30;
        const at = Math.max(0, stop! - 1 / fps);
        stop = null;
        playingOwn = false;
        filmEngine()?.playback.pause();
        filmEngine()?.playback.seek(at);
      }
      replayIfDue();
    };
    const workingChanged = (): void => {
      const now = isLive();
      const working = useWorking.getState().activity === 'working';
      if (now && !live) {
        following = true;
        madeThisTurn = false;
        replay = false;
      }
      if (!working && wasWorking && madeThisTurn) {
        madeThisTurn = false;
        replay = true;
      }
      wasWorking = working;
      live = now;
      replayIfDue();
    };

    last = sceneBuilds(useFilm.getState());
    const stops = [
      onPlaybackMoved(touch),
      useFilm.subscribe(filmChanged),
      usePlayback.subscribe(playbackChanged),
      useWorking.subscribe(workingChanged),
      useComments.subscribe(() => {
        if (commenting()) stop = null;
      }),
    ];
    return () => {
      for (const unsubscribe of stops) unsubscribe();
    };
  }, []);
}

function isLive(): boolean {
  const working = useWorking.getState();
  return working.activity === 'working' || working.asked !== null;
}
