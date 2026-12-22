/**
 * The Style menu of the agent's drawings: the styles in the order the menu
 * shows them, their names and what is said, which selected drawings it
 * restyles, and how a tile frames its preview.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { isDrawingStyle, type BoardElement, type DrawingStyle, type ElementId, type ImageElement } from '@openartifactsai/whiteboard-core';

/** The styles, as the menu lists them. */
export const STYLE_MENU_ORDER: readonly DrawingStyle[] = ['draft', 'marker', 'watercolor', 'blueprint', 'comic', 'paper', 'plain'];

/** Each style's name. */
export const DRAWING_STYLE_NAMES: Readonly<Record<DrawingStyle, string>> = {
  draft: uiText('Draft'),
  marker: uiText('Marker'),
  watercolor: uiText('Watercolor'),
  blueprint: uiText('Blueprint'),
  comic: uiText('Comic'),
  paper: uiText('Paper'),
  plain: uiText('Plain'),
};

/** The menu's words. */
export const STYLE_MESSAGES = {
  name: uiText('Style'),
  /** The trigger's name with the selection's style (`undefined`: the drawings differ). */
  label: (style: DrawingStyle | undefined): string => uiFormat`Style: ${style === undefined ? uiText('Mixed') : DRAWING_STYLE_NAMES[style]}`,
  /** Said after a restyle. */
  restyled: (style: DrawingStyle): string => uiFormat`Style: ${DRAWING_STYLE_NAMES[style]}`,
  pin: uiText('Pin for the agent\u2019s next drawings'),
  unpin: uiText('Unpin'),
  pinLabel: (style: DrawingStyle): string => uiFormat`Pin ${DRAWING_STYLE_NAMES[style]} for the agent\u2019s next drawings`,
  /** Said after pinning (`undefined`: unpinned). */
  pinned: (style: DrawingStyle | undefined): string => (style === undefined ? uiText('Unpinned') : uiFormat`${DRAWING_STYLE_NAMES[style]} pinned`),
  refused: (style: DrawingStyle): string => uiFormat`${DRAWING_STYLE_NAMES[style]} doesn\u2019t work on this drawing.`,
} as const;

/** Characters of styled drawings, front to back, past which the menu leaves the rest out. */
export const STYLE_MENU_BUDGET_CHARS = 1_200_000;
/** What each styled drawing adds to {@link STYLE_MENU_BUDGET_CHARS} besides its source. */
export const STYLE_MENU_PER_DRAWING_CHARS = 4_000;

/** The styled drawings of a board, in drawing order, that come after the budget is spent. */
export function drawingsPastStyleBudget(elements: readonly BoardElement[]): Set<ElementId> {
  let spent = 0;
  const past = new Set<ElementId>();
  for (const element of elements) {
    if (element.type !== 'image' || element.style === undefined) continue;
    spent += element.src.length + STYLE_MENU_PER_DRAWING_CHARS;
    if (spent > STYLE_MENU_BUDGET_CHARS) past.add(element.id);
  }
  return past;
}

/**
 * The selected drawings the Style menu restyles: the agent's drawings with
 * a style, within the budget, that are not grey boxes (screen sketches keep
 * the style the agent gave them).
 */
export function styleMenuDrawings(selected: readonly BoardElement[], elements: readonly BoardElement[], unreadable: (src: string) => boolean): ImageElement[] {
  const styled = selected.filter((element): element is ImageElement => element.type === 'image' && element.video === undefined && element.sketch === undefined && isDrawingStyle(element.style));
  if (styled.length === 0) return [];
  const past = drawingsPastStyleBudget(elements);
  return styled.filter((element) => !past.has(element.id) && !unreadable(element.src));
}

/** The style the drawings share, or `undefined` when they differ. */
export function sharedDrawingStyle(drawings: readonly ImageElement[]): DrawingStyle | undefined {
  const [first, ...rest] = drawings;
  const style = first?.style;
  return isDrawingStyle(style) && rest.every((element) => element.style === style) ? style : undefined;
}

/** A tile's preview size, px. */
export const STYLE_TILE_PREVIEW = { w: 58, h: 40 } as const;

/** The box a tile's preview fills: the drawing scaled to fit the tile, centered on it. */
export function styleTilePlacement(w: number, h: number): { width: number; height: number; marginLeft: number; marginTop: number } {
  const scale = Math.min(STYLE_TILE_PREVIEW.w / Math.max(w, 1), STYLE_TILE_PREVIEW.h / Math.max(h, 1));
  const width = w * scale;
  const height = h * scale;
  return { width, height, marginLeft: -width / 2, marginTop: -height / 2 };
}
