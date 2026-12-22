/**
 * Pure parts of picking a screen sketch's parts (see
 * `services/screen-parts.ts`): what each part is called and what is said.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { screenPartHolder, type ScreenPart, type ScreenParts } from '@openartifactsai/whiteboard-core';
import { layerLabel } from './layer-picking.ts';

/** What a part with no words of its own is called, by the tags that are one. */
const KINDS: ReadonlyArray<readonly [string, readonly string[]]> = [
  [uiText('Button'), ['button']],
  [uiText('Field'), ['input', 'select', 'textarea']],
  [uiText('Icon'), ['i', 'svg']],
  [uiText('Image'), ['canvas', 'img', 'picture', 'video']],
  [uiText('Line'), ['hr']],
  [uiText('List'), ['ol', 'ul']],
  [uiText('Menu'), ['nav']],
  [uiText('Progress bar'), ['progress']],
  [uiText('Table'), ['table']],
  [uiText('Text'), ['p']],
];
const KIND_OF_TAG: ReadonlyMap<string, string> = new Map(KINDS.flatMap(([kind, tags]) => tags.map((tag) => [tag, kind] as const)));
/** What a part of any other tag is called: whether it holds parts or not. */
const HOLDER_KIND = uiText('Card');
const LEAF_KIND = uiText('Block');

/** Parts whose first words belong to an item inside them, not to them. */
const NAMED_BY_KIND = new Set(['table', 'ul', 'ol', 'nav']);

/** Longest part name in a list or on the bar, and as read in full. */
export const PART_NAME_CHARS = 40;
export const PART_WHOLE_NAME_CHARS = 200;

/** A part's own words (none for a table, list or menu). */
function ownWords(part: Pick<ScreenPart, 'tag' | 'first'>): string {
  return NAMED_BY_KIND.has(part.tag) ? '' : part.first.replace(/\s+/g, ' ').trim();
}

/** A part's name: its own words, else what it is; cut to `most` characters. */
export function screenPartName(part: Pick<ScreenPart, 'tag' | 'first' | 'holds'>, most: number = PART_NAME_CHARS): string {
  const chars = [...(ownWords(part) || (KIND_OF_TAG.get(part.tag) ?? (part.holds ? HOLDER_KIND : LEAF_KIND)))];
  return chars.length > most ? `${chars.slice(0, most - 1).join('').trimEnd()}…` : chars.join('');
}

/** The part a part is listed in: the nearest one around it with words of its own, else the one right around it. */
function namedHolder(screen: ScreenParts, part: ScreenPart): ScreenPart | undefined {
  const first = screenPartHolder(screen, part);
  for (let up = first; up !== undefined; up = screenPartHolder(screen, up)) if (ownWords(up) !== '') return up;
  return first;
}

/** A part's name in a list of every part: "{name}, in {holder}" inside another part. */
export function screenPartRowName(screen: ScreenParts, part: ScreenPart): string {
  const holder = namedHolder(screen, part);
  const name = screenPartName(part);
  return holder === undefined ? name : uiFormat`${name}, in \u2068${screenPartName(holder)}\u2069`;
}

/** How many parts a part sits inside, below the parts offered first. */
export function screenPartDepth(screen: ScreenParts, part: ScreenPart): number {
  let depth = 0;
  for (let up = screenPartHolder(screen, part); up !== undefined; up = screenPartHolder(screen, up)) depth += 1;
  return depth;
}

/** What is said about a screen sketch's parts where it differs from a drawing's layers. */
export const SCREEN_LAYER_MESSAGES = {
  list: uiText('Layers of this screen'),
  whole: uiText('This works on the whole screen sketch, not on one layer.'),
  held: uiText('That works on the whole screen sketch, so nothing was done. Press Esc first.'),
  ended: uiText('Whole screen sketch selected'),
  refused: uiText('This part can\u2019t be moved or hidden by hand, so nothing was done. Ask the agent to change the screen.'),
} as const;

/** Which way a part was nudged. */
export type PartWay = 'left' | 'right' | 'up' | 'down';

/** The way of an arrow-key step. */
export function partWayOf(dx: number, dy: number): PartWay {
  return dx < 0 ? 'left' : dx > 0 ? 'right' : dy < 0 ? 'up' : 'down';
}

/** Said when a part was moved: which way, when every step went the same way. */
export function partMovedMessage(name: string, way: PartWay | undefined): string {
  const named = `\u2068${layerLabel(name)}\u2069`;
  return way === undefined ? uiFormat`${named} moved` : uiFormat`${named} moved ${way}`;
}

/** Undo label of a part's move. */
export const PART_MOVE_LABEL = uiText('Move layer');
