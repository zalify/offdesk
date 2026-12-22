/**
 * The words of items on a page that is not open, read from the board
 * rather than from what is drawn: a table's cells, a picture's alt text,
 * and the text of notes, shapes, free text and sections.
 */

import { imageAltText, tableCellGrid, textProfileForElement, textWithListPrefixes, type BoardElement } from '@openartifactsai/whiteboard-core';
import { collapseFindSpaces, findOffsets } from './find-text.ts';

/** The words of an item on a page that is not open, piece by piece. */
export function elementWords(element: BoardElement): string[] {
  const profile = textProfileForElement(element);
  switch (element.type) {
    case 'table':
      return tableCellGrid(element)
        .flat()
        .map((cell) => textWithListPrefixes(cell, profile));
    case 'arrow':
      return element.label ? [element.label] : [];
    case 'image':
      return [...(element.sketchWords ?? []).map((word) => word.text), imageAltText(element)];
    case 'note':
    case 'shape':
    case 'text':
    case 'container':
      return [textWithListPrefixes(element.text, profile)];
    default:
      return [];
  }
}

/** How many times a query is in an item's words. */
export function countInWords(words: readonly string[], query: string, matchCase = false): number {
  return words.reduce((sum, piece) => sum + findOffsets(collapseFindSpaces(piece), collapseFindSpaces(query), matchCase).length, 0);
}
