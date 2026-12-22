/**
 * A ratio under the pointer or the focus is loaded ahead on a hidden, soundless player, so its typefaces, pictures and
 * code are at hand by the time it is chosen. It is let go a while after the pointer leaves, or when another is warmed.
 */

import { filmViewKey, type FilmView } from '@openartifactsai/motion-core';
import { storedFilmDocuments } from '../host/live-film.ts';
import { viewDocuments } from '../versions/lens.ts';
import { Follower } from '../versions/follower.ts';

export const WARM_HOLD_MS = 15_000;

let warm: { key: string; follower: Follower; host: HTMLDivElement } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

function drop(): void {
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
  if (warm === null) return;
  warm.follower.dispose();
  warm.host.remove();
  warm = null;
}

/** Starts loading `view` (once: warming the same view again only keeps it longer). */
export function warmView(view: FilmView): void {
  const key = filmViewKey(view);
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
  if (warm?.key === key) return;
  drop();
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:0;bottom:0;width:96px;height:96px;opacity:0;pointer-events:none;z-index:-1;overflow:hidden';
  host.setAttribute('aria-hidden', 'true');
  host.dataset.ratioWarm = key;
  document.body.appendChild(host);
  const follower = new Follower(host);
  warm = { key, follower, host };
  void follower.show(viewDocuments(storedFilmDocuments(), view));
}

/** The pointer or focus left: the warmed view is let go after a while. */
export function coolView(): void {
  if (warm === null || timer !== undefined) return;
  timer = setTimeout(drop, WARM_HOLD_MS);
}

export const disposeWarmView = drop;
