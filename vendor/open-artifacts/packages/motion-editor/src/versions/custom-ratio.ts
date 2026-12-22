import { MOST_CUSTOM_RATIOS, sameShape, shapeIdOfSize, sizeRatioName, type FilmSize, type FilmViewTile, type RatioShape } from '@openartifactsai/motion-core';
import * as words from './words.ts';

const TERM_PATTERN = /^\d{1,4}(?:[.,]\d{1,2})?$/;

/** A ratio's term as typed: up to four digits and two decimals (a point or a comma); null for anything else. */
export function readRatioTerm(text: string): number | null {
  const trimmed = text.trim();
  return TERM_PATTERN.test(trimmed) ? Number(trimmed.replace(',', '.')) : null;
}

/** A term as the field shows it: up to two decimals, no grouping. */
export const termText = (term: number): string => String(Math.round(term * 100) / 100);

/** How a size is named on its tile and in the menus: `Tall, 9:16`, or its ratio. */
export const sizeLabel = (size: FilmSize): string => words.shapeLabel(shapeIdOfSize(size), sizeRatioName(size));

/** Why a typed ratio can't be asked for: the open version has it, or it is on its way; null when it can. */
export function customRatioProblem(shape: RatioShape, tiles: readonly FilmViewTile[], waiting: readonly RatioShape[]): string | null {
  if (tiles.some((tile) => sameShape(tile.size, shape))) return words.alreadyAdded(sizeLabel(shape));
  if (waiting.some((one) => sameShape(one, shape))) return words.ON_ITS_WAY;
  return null;
}

/** The open version has, or waits for, as many ratios beyond the four as a film may list. */
export function customRatiosFull(tiles: readonly FilmViewTile[], waiting: readonly RatioShape[]): boolean {
  const custom = tiles.filter((tile) => tile.shape?.id === 'custom').length + waiting.filter((shape) => shape.id === 'custom').length;
  return custom >= MOST_CUSTOM_RATIOS;
}
