import { useEffect, useState } from 'react';
import { playSeconds } from '@openartifactsai/motion-core';
import { filmEngine } from '../engine/engine-context.ts';
import { selectFps, useFilm } from '../stores/film.ts';

/** A still of the moment `t` (`width` pixels wide) as an image URL, once the preview stage has drawn it. */
export function useStill(t: number | null, width: number, revision?: string): string | null {
  const filmRevision = useFilm((s) => s.revision);
  const ready = useFilm((s) => s.stage === 'ready');
  const fps = useFilm(selectFps);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const thumbnails = filmEngine()?.thumbnails;
    if (t === null || !ready || thumbnails === undefined || width <= 0) return setUrl(null);
    const at = playSeconds(t);
    const kept = thumbnails.peek(at, fps, width, revision);
    if (kept !== undefined) return setUrl(kept);
    let current = true;
    void thumbnails.get(at, fps, width, revision).then((still) => {
      if (current) setUrl(still);
    });
    return () => {
      current = false;
    };
  }, [t, width, revision, filmRevision, ready, fps]);
  return url;
}

/** True when the still at `url` is one flat colour. */
export const isBlankStill = (url: string | null): boolean => url !== null && filmEngine()?.thumbnails.isBlank(url) === true;

/** The revision a scene card's stills are kept under, or `undefined` before the film is loaded. */
export function useCardRevision(scene: { key: string | null; before: string | null; start: number; dur: number }): string | undefined {
  useFilm((s) => s.revision);
  return filmEngine()?.thumbnails.sceneRevision(scene);
}

/**
 * The first of `times` whose still is not blank, for a card whose stills are blank; `null` while none is found or
 * when `wanted` is false. The moments are tried one at a time.
 */
export function useCoverStill(times: readonly number[], width: number, revision: string | undefined, wanted: boolean): string | null {
  const filmRevision = useFilm((s) => s.revision);
  const ready = useFilm((s) => s.stage === 'ready');
  const fps = useFilm(selectFps);
  const [cover, setCover] = useState<string | null>(null);
  const key = times.join(',');
  useEffect(() => {
    const thumbnails = filmEngine()?.thumbnails;
    if (!wanted || !ready || thumbnails === undefined || width <= 0) return setCover(null);
    let current = true;
    void (async () => {
      for (const t of key === '' ? [] : key.split(',').map(Number)) {
        const still = await thumbnails.get(playSeconds(t), fps, width, revision);
        if (!current) return;
        if (still !== null && !thumbnails.isBlank(still)) return setCover(still);
      }
      if (current) setCover(null);
    })();
    return () => {
      current = false;
    };
  }, [key, width, revision, filmRevision, ready, fps, wanted]);
  return cover;
}
