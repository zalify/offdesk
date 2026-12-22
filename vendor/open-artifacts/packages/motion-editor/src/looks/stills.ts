/**
 * Pictures of the looks' frames, drawn one at a time on a hidden soundless stage of their own: each frame is a
 * one-scene film of its HTML with the film's assets, so pictures and fonts load as they will in the film.
 */

import { firstLookDocuments, type FirstLook, type FirstLooks } from '@openartifactsai/motion-core';
import type { DocumentValue } from '@openartifactsai/live-store';
import type { FilmDocuments } from '../host/live-film.ts';

type Entry = readonly [string, DocumentValue];
import { Follower, stillTime } from '../versions/follower.ts';

/** How wide a frame's picture is drawn. */
export const LOOK_STILL_WIDTH = 720;
/** A frame that is not drawn by then counts as not drawn (it is tried again later, waiting twice as long). */
export const LOOK_STILL_WAIT_MS = 15_000;

let follower: Follower | null = null;
let host: HTMLDivElement | null = null;
let queue: Promise<unknown> = Promise.resolve();
const kept = new Map<string, string>();

function stage(): Follower {
  if (follower !== null) return follower;
  host = document.createElement('div');
  host.style.cssText = 'position:fixed;right:0;bottom:0;width:240px;height:240px;opacity:0;pointer-events:none;z-index:-1;overflow:hidden';
  host.setAttribute('aria-hidden', 'true');
  document.body.appendChild(host);
  follower = new Follower(host);
  return follower;
}

function ready(player: Follower, documents: FilmDocuments, wait: number): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (drawn: boolean): void => {
      clearTimeout(timer);
      stop();
      resolve(drawn);
    };
    const timer = setTimeout(() => finish(false), wait);
    const stop = player.onMeta((meta) => finish(meta !== null));
    void player.show(documents).then(() => {
      if (player.meta !== null) finish(true);
    });
  });
}

/** The film's uploads and pictures, for the looks to use. */
export function filmAssets(documents: FilmDocuments): Entry[] {
  return [...documents].filter(([path]) => path.startsWith('assets/'));
}

/** A key that changes when what frame `frame` of the look draws does. */
export function lookFrameKey(look: Pick<FirstLook, 'code' | 'fonts'>, size: Pick<FirstLooks, 'width' | 'height'>, frame: number, assets: readonly Entry[]): string {
  return JSON.stringify([look.code ?? '', look.fonts ?? null, size.width, size.height, frame, assets]);
}

/** A picture of frame `frame` of a look, or `null` when it can't be drawn in `wait` milliseconds. */
export function lookFrameStill(
  look: Pick<FirstLook, 'code' | 'fonts'>,
  size: Pick<FirstLooks, 'width' | 'height'>,
  frame: number,
  assets: readonly Entry[],
  wait: number = LOOK_STILL_WAIT_MS,
): Promise<string | null> {
  const key = lookFrameKey(look, size, frame, assets);
  const known = kept.get(key);
  if (known !== undefined) return Promise.resolve(known);
  const draw = queue.then(async () => {
    const player = stage();
    if (!(await ready(player, firstLookDocuments(look, size, frame, assets), wait)) || player.meta === null) return null;
    const url = await player.still(stillTime(player.meta), LOOK_STILL_WIDTH);
    if (url !== null) kept.set(key, url);
    return url;
  });
  queue = draw.catch(() => null);
  return draw;
}

export function disposeLookStills(): void {
  follower?.dispose();
  host?.remove();
  follower = null;
  host = null;
  for (const url of kept.values()) URL.revokeObjectURL(url);
  kept.clear();
}
