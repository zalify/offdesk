/**
 * Playback as the page asks for it: buttons, keys, the timeline and comments call these, never the engine's parts.
 * Each is a no-op before the engine runs. Calls from a click or key press also wake the sound (browsers allow
 * audio to start only then).
 */

import type { LoopSpan } from '@openartifactsai/motion-core';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { writePreferences } from '../stores/preferences.ts';
import { filmEngine } from './engine-context.ts';

const moveListeners = new Set<() => void>();

/** Calls `listener` whenever the page plays, pauses or moves the playhead through these actions; returns the way to stop. */
export function onPlaybackMoved(listener: () => void): () => void {
  moveListeners.add(listener);
  return () => moveListeners.delete(listener);
}

const moved = (): void => {
  for (const listener of moveListeners) listener();
};

/**
 * What holds the playhead on one frame while marks are drawn on it (comments/annotate.ts): `held` says whether a
 * move must wait (marks not posted yet name this frame), `refused` tells the person why it did not move, `at` keeps a
 * moment on the start of its frame while a mark tool is in hand, and `playing` hears that the film is about to play.
 */
export interface PlaybackHold {
  held(): boolean;
  refused(): void;
  at(t: number): number;
  playing(): void;
}

let hold: PlaybackHold | null = null;

/** Sets what holds the playhead (`null`: nothing); returns the way to let go of it. */
export function holdPlayback(next: PlaybackHold | null): () => void {
  hold = next;
  return () => {
    if (hold === next) hold = null;
  };
}

export function play(): void {
  const engine = filmEngine();
  if (engine === null) return;
  if (hold?.held()) return hold.refused();
  hold?.playing();
  moved();
  engine.sound.prime();
  engine.playback.play();
}

export function pause(): void {
  moved();
  filmEngine()?.playback.pause();
}

export function togglePlay(): void {
  if (usePlayback.getState().playing) pause();
  else play();
}

/** Moves the playhead to `t` seconds as played; playing goes on from there. */
export function seekTo(t: number): void {
  const engine = filmEngine();
  if (engine === null) return;
  const at = hold === null ? t : hold.at(t);
  if (hold?.held() && Math.abs(at - hold.at(engine.playback.time)) > 1e-6) return hold.refused();
  moved();
  engine.playback.seek(at);
}

export function seekBy(delta: number): void {
  seekTo(usePlayback.getState().time + delta);
}

export function restart(): void {
  seekTo(0);
  play();
}

/** Steps whole frames (pausing first): a frame forward with 1, back with -1. */
export function stepFrames(frames: number): void {
  pause();
  const fps = useFilm.getState().meta?.fps ?? 30;
  const at = Math.round(usePlayback.getState().time * fps) + frames;
  seekTo(at / fps);
}

/** Loops `span` (seconds as played) until it is set to null; the Loop setting stays as it is. */
export function setLoopSpan(span: LoopSpan | null): void {
  filmEngine()?.playback.setSpan(span);
}

export function setLoop(loop: boolean): void {
  filmEngine()?.playback.setLoop(loop);
  usePlayback.setState({ loop });
  writePreferences({ loop, volume: usePlayback.getState().volume });
}

export function setMuted(muted: boolean): void {
  const engine = filmEngine();
  if (engine === null) return;
  engine.sound.setMuted(muted);
}

export function toggleMuted(): void {
  setMuted(!usePlayback.getState().muted);
}

export function setVolume(volume: number): void {
  const engine = filmEngine();
  if (engine === null) return;
  engine.sound.setVolume(volume);
  if (volume > 0 && usePlayback.getState().muted) engine.sound.setMuted(false);
  writePreferences({ loop: usePlayback.getState().loop, volume: Math.min(1, Math.max(0, volume)) });
}

/** Play seconds per second for the whole film (the sound follows). */
export function setRate(rate: number): void {
  filmEngine()?.sound.setRate(rate);
}
