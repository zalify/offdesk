/**
 * The film's thumbnail frame (`film/cover`): choosing the frame at the playhead, going back to the first frame, each
 * an undoable step, and showing that frame when the thumbnail is taken.
 */

import { useSyncExternalStore } from 'react';
import { announce } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import {
  FILM_COVER_PATH,
  coverAtPlay,
  coverPlayTime,
  filmCoverRecord,
  partSceneId,
  playSeconds,
  readFilmCover,
  sameCover,
  type FilmCover,
} from '@openartifactsai/motion-core';
import { pause, seekTo } from '../engine/actions.ts';
import { pushUndo } from '../engine/undo.ts';
import { filmSource, storedFilmDocuments, writeStoredFilmDocuments } from '../host/live-film.ts';
import { selectFps, useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { formatPlaybackTime } from '../transport/time-format.ts';
import * as words from './words.ts';

const storedCover = (): unknown => storedFilmDocuments().get(FILM_COVER_PATH);

export const readCover = (): FilmCover | null => readFilmCover(storedCover());

/** The cover as stored, kept for as long as its document is the same. */
export function useCover(): FilmCover | null {
  const stored = useSyncExternalStore(filmSource.subscribe, storedCover, storedCover);
  return readFilmCover(stored);
}

/** Where the cover is in the film as played now, or `null`. */
export function coverTime(cover: FilmCover | null): number | null {
  const { clock } = useFilm.getState();
  return clock === null ? null : coverPlayTime(clock, cover, selectFps(useFilm.getState()));
}

/** True when the playhead's moment is in a scene the agent has not made yet. */
export function sceneNotMadeAt(time: number): boolean {
  const { clock, meta } = useFilm.getState();
  const part = clock?.parts[clock.partAtPlay(playSeconds(time))];
  const id = part === undefined ? null : partSceneId(part);
  const report = id === null ? undefined : meta?.scenes?.find((scene) => scene.id === id);
  return report !== undefined && (report.state === 'todo' || report.state === 'failed');
}

function writeCover(cover: FilmCover | null): boolean {
  return writeStoredFilmDocuments(new Map([[FILM_COVER_PATH, cover === null ? null : filmCoverRecord(cover)]]));
}

/** Sets the cover (`null`: none, the film's first frame) as a step Undo takes back. */
function setCover(next: FilmCover | null): boolean {
  const was = readCover();
  if (sameCover(was, next)) return true;
  if (!writeCover(next)) return false;
  const step = (from: FilmCover | null, to: FilmCover | null) => (): void => {
    if (sameCover(readCover(), from)) writeCover(to);
  };
  pushUndo({ label: words.SET_THUMBNAIL, undo: step(next, was), redo: step(was, next) });
  return true;
}

const tell = (text: string): void => {
  toast.add({ title: text });
  announce(text);
};

/** Makes the frame at the playhead the thumbnail. */
export function chooseThisFrame(): void {
  pause();
  const { clock } = useFilm.getState();
  const time = usePlayback.getState().time;
  if (clock === null) return;
  if (sceneNotMadeAt(time)) return tell(words.SCENE_NOT_MADE);
  if (setCover(coverAtPlay(clock, time))) tell(words.frameChosen(formatPlaybackTime(time)));
}

/** Goes back to the first frame as the thumbnail. */
export function chooseOriginal(): void {
  if (setCover(null)) tell(words.BACK_TO_ORIGINAL);
}

/** The stage's `data-thumbnail-frame` while the page is loading (`wait`) or holds a cover not yet shown (`ready`). */
export type ThumbnailFrameState = 'wait' | 'ready' | 'shown' | null;

/**
 * Keeps `data-thumbnail-frame` on the stage element for whoever takes the film's thumbnail: `wait` until the film is
 * ready, then `ready` when it has a cover to show (a `showthumbnailframe` event moves the playhead there and makes it
 * `shown` once the frame is drawn), and nothing when the first frame is the thumbnail.
 */
export function watchThumbnailFrame(stage: HTMLElement): () => void {
  let shown = false;
  let timer = 0;
  const mark = (state: ThumbnailFrameState): void => {
    if (state === null) stage.removeAttribute('data-thumbnail-frame');
    else stage.setAttribute('data-thumbnail-frame', state);
  };
  const target = (): number | null => {
    const time = coverTime(readCover());
    return time === null || sceneNotMadeAt(time) ? null : time;
  };
  const update = (): void => {
    if (shown) return;
    const { stage: phase } = useFilm.getState();
    if (phase === 'error') return mark(null);
    if (!filmSource.loaded() || phase !== 'ready') return mark('wait');
    mark(target() === null ? null : 'ready');
  };
  const show = (): void => {
    const time = target();
    if (time === null || shown) return;
    shown = true;
    pause();
    seekTo(time);
    window.clearTimeout(timer);
    // The stage draws the frame it was sent within a paint or two; the attribute says so a little after.
    timer = window.setTimeout(() => mark('shown'), 400);
  };
  update();
  const stops = [useFilm.subscribe(update), filmSource.subscribe(update)];
  stage.addEventListener('showthumbnailframe', show);
  return () => {
    window.clearTimeout(timer);
    stage.removeEventListener('showthumbnailframe', show);
    for (const stop of stops) stop();
    mark(null);
  };
}
