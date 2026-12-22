import { uiFormat, uiText } from '../i18n/locale.ts';
/**
 * A picture or video dropped on an artboard while it plays is not placed:
 * the notice says how to place it from where the drop happened.
 */

/** Where the drop happened: a Prototype view screen, or an artboard playing on the canvas. */
export type DropPlace = 'prototype' | 'canvas';

export function mediaDropNotice(place: DropPlace, video: boolean): string {
  const what = video ? uiText('Video') : uiText('Image');
  return place === 'prototype' ? uiFormat`${what} dropped \u2014 open the Properties panel to place it.` : uiFormat`${what} dropped. Press Stop on that artboard to place it.`;
}

/** Notices of this kind are shown at most once in this long. */
export const MEDIA_DROP_QUIET_MS = 5000;
