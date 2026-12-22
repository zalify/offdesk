import { trimWordQuotes } from './matching.ts';
import type { BorderStyle, Color, Edges } from '@openartifactsai/sheets-core';
import type { MenuCommand } from './matching.ts';
import type { BorderChoice, BorderLine } from '../../format/borders.ts';
/** The words the search menu reads borders from, in the words of the page. */
export interface BordersVocabulary {
  passedOver: Set<string>;
  styleSaidBy: (word: string) => BorderStyle | null;
  colorSaidBy: (word: string) => Exclude<Color, { kind: 'none' }> | null;
  saysItIsABorder: Set<string>;
  saysOuterByItself: Set<string>;
  wordsOfPen: string[];
  namesOfEdges: (edges: Edges) => string[][];
}
/** The vocabulary of borders, and the name of the borders tool it was built for. */
export interface BordersVocabularyCache {
  forToolNamed: string;
  vocabulary: BordersVocabulary;
}
/** What the commands of borders typed in the search menu do. */
export interface BorderCommandsActions {
  onBordersChosen: (choice: BorderChoice, pen: Partial<BorderLine>) => void;
}
export const wordsOfText = (text: string) =>
  text
    .normalize('NFD')
    .replaceAll(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll('’', "'")
    .split(/[^\p{L}\p{N}']+/u)
    .map(trimWordQuotes)
    .filter((word) => word !== '');
export const singleWords = (texts: readonly string[]) => texts.filter((text) => wordsOfText(text).length === 1);
