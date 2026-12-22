/**
 * Stills of views for the strip's tiles, taken one at a time on a hidden stage of their own and kept by what the view
 * plays, so a tile keeps its picture until its film changes.
 */

import { useEffect, useState } from 'react';
import { stageKey } from '../engine/stage-film.ts';
import { decodeFilm, type FilmView } from '@openartifactsai/motion-core';
import { filmSource, storedFilmDocuments, type FilmDocuments } from '../host/live-film.ts';
import { viewDocuments } from './lens.ts';
import { Follower, stillTime } from './follower.ts';
import { filmWash, type FilmWash } from '../blank/wash.ts';

export const MAX_KEPT_VIEW_STILLS = 64;
const STILL_WIDTH = 160;
const LOAD_WAIT_MS = 20_000;

const kept = new Map<string, string>();
const asked = new Map<string, Promise<string | null>>();
let follower: Follower | null = null;
let host: HTMLDivElement | null = null;
let queue: Promise<unknown> = Promise.resolve();

function stage(): Follower {
  if (follower !== null) return follower;
  host = document.createElement('div');
  host.style.cssText = 'position:fixed;right:0;bottom:0;width:160px;height:160px;opacity:0;pointer-events:none;z-index:-1;overflow:hidden';
  host.setAttribute('aria-hidden', 'true');
  document.body.appendChild(host);
  follower = new Follower(host);
  return follower;
}

function loaded(player: Follower, documents: FilmDocuments): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      stop();
      resolve(false);
    }, LOAD_WAIT_MS);
    const stop = player.onMeta((meta) => {
      clearTimeout(timer);
      stop();
      resolve(meta !== null);
    });
    void player.show(documents).then(() => {
      if (player.meta === null) return;
      clearTimeout(timer);
      stop();
      resolve(true);
    });
  });
}

async function take(documents: FilmDocuments): Promise<string | null> {
  const player = stage();
  if (!(await loaded(player, documents)) || player.meta === null) return null;
  return player.still(stillTime(player.meta), STILL_WIDTH);
}

function keep(key: string, url: string): void {
  kept.set(key, url);
  while (kept.size > MAX_KEPT_VIEW_STILLS) {
    const [oldest, oldUrl] = kept.entries().next().value ?? [];
    if (oldest === undefined || oldUrl === undefined) break;
    kept.delete(oldest);
    URL.revokeObjectURL(oldUrl);
  }
}

/** A still of the view as it is now, or `null` while there is none. */
export function viewStill(documents: FilmDocuments): {
  key: string;
  url: string | null;
  pending: Promise<string | null> | null;
} {
  const film = decodeFilm(documents);
  if (film.script.trim() === '') return { key: '', url: null, pending: null };
  const key = stageKey(film);
  const url = kept.get(key);
  if (url !== undefined) return { key, url, pending: null };
  const already = asked.get(key);
  if (already !== undefined) return { key, url: null, pending: already };
  const pull = queue.then(() => take(documents));
  queue = pull.catch(() => null);
  asked.set(key, pull);
  void pull.then((taken) => {
    asked.delete(key);
    if (taken !== null) keep(key, taken);
  });
  return { key, url: null, pending: pull };
}

/** The still of a view for a tile; follows the film as it changes. */
export function useViewStill(view: FilmView, enabled = true): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = (): void => {
      const found = viewStill(viewDocuments(storedFilmDocuments(), view));
      if (found.url !== null || found.pending === null) setUrl(found.url);
      void found.pending?.then((taken) => {
        if (live && taken !== null) setUrl(kept.get(found.key) ?? taken);
      });
    };
    look();
    const stop = filmSource.subscribe(() => {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(look, 1000);
    });
    return () => {
      live = false;
      stop();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [view.version, view.ratio, enabled]);
  return url;
}

export function disposeViewStills(): void {
  follower?.dispose();
  host?.remove();
  follower = null;
  host = null;
  for (const url of kept.values()) URL.revokeObjectURL(url);
  kept.clear();
  asked.clear();
}

/** The colours a view's version is washed in until its still is in: its palette, as its blank look shows it. */
export function useViewWash(view: FilmView): FilmWash['colors'] {
  const [colors, setColors] = useState<FilmWash['colors']>(null);
  useEffect(() => {
    const look = (): void => {
      const next = filmWash(decodeFilm(viewDocuments(storedFilmDocuments(), view))).colors;
      setColors((was) => (was?.join() === next?.join() ? was : next));
    };
    look();
    return filmSource.subscribe(look);
  }, [view.version, view.ratio]);
  return colors;
}
