/**
 * What people are told about a screen sketch: why it could not be drawn,
 * what to ask the agent, and the words it shows.
 */

import { uiText } from '../i18n/locale.ts';
import { BOARD_THEME_COLORS, blueprintWordInk, screenSketchTrouble, type BoardElement, type ColorScheme, type ImageElement, type ScreenSketchTrouble, type SketchWord } from '@openartifactsai/whiteboard-core';

/** Why a screen sketch could not be drawn, as a sentence. */
const COULD_NOT_DRAW: Readonly<Record<ScreenSketchTrouble, string>> = {
  budget: uiText('Couldn\u2019t draw this screen sketch: too many screens on this board'),
  over: uiText('Couldn\u2019t draw this screen sketch: too much on this screen'),
  fault: uiText('Couldn\u2019t draw this screen sketch'),
};

/** What to ask the agent for, by why it was not drawn. */
const ASK_THE_AGENT: Readonly<Record<ScreenSketchTrouble, string>> = {
  budget: uiText('Ask the agent to remove some screens.'),
  over: uiText('Ask the agent to split it into smaller screens.'),
  fault: uiText('Ask the agent to draw it again.'),
};

/** The line shown in place of a sketch that was not drawn. */
export function sketchNotDrawnText(why: string): string {
  return `${COULD_NOT_DRAW[screenSketchTrouble(why)]}.`;
}

/** The name screen readers give a sketch that was not drawn (with its words, when it has some). */
export function sketchNotDrawnName(why: string, words?: string): string {
  const title = COULD_NOT_DRAW[screenSketchTrouble(why)];
  return words === undefined ? title : `${title}, ${words}`;
}

/** What to ask the agent to get a sketch drawn. */
export function sketchAskText(why: string): string {
  return ASK_THE_AGENT[screenSketchTrouble(why)];
}

/** Whether an element is a screen sketch. */
export function isScreenSketch(element: BoardElement | undefined): element is ImageElement & { sketch: string } {
  return element?.type === 'image' && element.sketch !== undefined;
}

/** Why a screen sketch is shown greyed out (undefined: it is drawn, or not a sketch). */
export function sketchNotDrawnWhy(element: ImageElement): string | undefined {
  return element.sketch !== undefined && element.sketchAt === undefined ? element.sketchWhy : undefined;
}

/** The words a drawn sketch shows, in reading order (empty when none). */
export function sketchWordsText(element: ImageElement): string {
  return (element.sketchWords ?? []).map((word) => word.text).join(' ');
}

/** The DOM id of the line asking the agent to redraw a sketch. */
export function sketchAskId(id: string): string {
  return `wb-${id}-sketch-ask`;
}

/** How one word of a sketch is inked: its color (unset: the board's ink) and a halo behind it. */
export interface SketchWordInk {
  color?: string;
  halo?: string;
}

/**
 * The ink of a sketch word in a look and scheme. A word on a colored box
 * is set in dark ink (in blueprint, whichever ink reads on the box's blue
 * fill), and on a dark board it is haloed in the box's color so it reads
 * where the chalk pen darkened the box. Other words keep the board's ink.
 */
export function sketchWordInk(word: Pick<SketchWord, 'paper'>, style: string | undefined, scheme: ColorScheme): SketchWordInk {
  if (word.paper === undefined) return {};
  const color = (style === 'blueprint' ? blueprintWordInk(word.paper, scheme) : undefined) ?? BOARD_THEME_COLORS.light.ink;
  return scheme === 'dark' && color !== BOARD_THEME_COLORS.dark.ink ? { color, halo: word.paper } : { color };
}

/** Where a word's halo is cast around it, in em. */
const HALO_OFFSETS = [
  ...[0, 45, 90, 135, 180, 225, 270, 315].map((degrees) => {
    const angle = (degrees * Math.PI) / 180;
    return `${(0.07 * Math.cos(angle)).toFixed(3)}em ${(0.07 * Math.sin(angle)).toFixed(3)}em .03em`;
  }),
  '0 0 .12em',
  '0 0 .12em',
];

/** A text shadow that rings a word in `color`. */
export function wordHaloShadow(color: string): string {
  return HALO_OFFSETS.map((offset) => `${offset} ${color}`).join(',');
}

/** Room around a word that its clip keeps (larger than any word). */
const CLIP_REACH = 9999;

/** A clip that keeps everything but the boxes over a word, in the word's own coordinates. */
export function sketchWordClip(word: Pick<SketchWord, 'x' | 'y' | 'under'>): string | undefined {
  if (word.under === undefined || word.under.length === 0) return undefined;
  const all = `M${-CLIP_REACH} ${-CLIP_REACH}H${CLIP_REACH}V${CLIP_REACH}H${-CLIP_REACH}Z`;
  const holes = word.under.map(([left, top, right, bottom]) => `M${left - word.x} ${top - word.y}H${right - word.x}V${bottom - word.y}H${left - word.x}Z`).join('');
  return `path(evenodd, "${all}${holes}")`;
}
