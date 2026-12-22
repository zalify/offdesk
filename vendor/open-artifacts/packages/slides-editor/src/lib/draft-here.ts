/** What a screen reader hears on landing on the slide that holds the person's unsent comment. */

import { uiFormat } from '../i18n/locale.ts';
import { pagerText } from './inline-view.ts';

/** "Slide 3 of 9: Pricing. Your draft comment is here." (`index` is 0-based; no title, no colon part). */
export function draftHereAnnouncement(index: number, count: number, title: string | undefined): string {
  return uiFormat`${pagerText(index, count, title).announcement}. Your draft comment is here.`;
}
