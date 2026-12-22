import { createElement } from 'react';
import { addVideoAvailable } from '../clips/add-video.ts';
import { registerPanel } from '../panels/registry.ts';
import type { FilmState } from '../stores/film.ts';
import { TOOLBAR_ORDER } from '../transport/slots.ts';
import { MediaPanel } from './MediaPanel.tsx';
import { MEDIA } from './words.ts';

export const MEDIA_PANEL = 'media';

/** The tab is there once the film has a picture or video, or while videos can be added to it. */
const showsMedia = (state: FilmState): boolean => state.film?.assets.some((asset) => /^(?:image|video)\//.test(asset.mime)) === true || addVideoAvailable();

/** The Media tab beside Properties and Theme. */
export function installMedia(): () => void {
  return registerPanel({ id: MEDIA_PANEL, label: MEDIA, order: TOOLBAR_ORDER.style + 1, when: showsMedia, render: () => createElement(MediaPanel) });
}
