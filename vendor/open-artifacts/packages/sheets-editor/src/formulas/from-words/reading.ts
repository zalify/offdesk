import type { CellArea, CellPosition } from '../../selection/model.ts';
import type { FormulaWhere } from './where.ts';
import type { HeldKind } from './area-holds.ts';
export type WordPieceKind = 'quoted' | 'nth' | 'address' | 'number' | 'word' | 'sign';
/** A piece of the words typed: a quoted text, a word, a number, an address or a sign, and where in the text it is. */
export interface WordPiece {
  kind: WordPieceKind;
  /** The piece lower-cased, or a quoted text without its quotes. */
  typed: string;
  from: number;
  to: number;
}
/** Words typed for a formula, split into pieces, and where the formula is to be written. */
export interface WordsReading {
  text: string;
  pieces: WordPiece[];
  where: FormulaWhere;
}
/** What a slot of a words template was read as: cells, a number or words, and how each goes into the formula. */
export interface Said {
  written: string;
  typed: string;
  cells: CellArea | null;
  number: number | null;
  isByHeading?: boolean;
}
/** A slot read from where it starts: what was said, and the piece after it. */
export type SlotReading = [said: Said, end: number];
export type SlotReader = (reading: WordsReading, start: number) => SlotReading[];
/** One part of a words template: a slot to read, or phrases (each a list of words) one of which must be typed. */
export type TemplatePart = { slot: string } | { phrases: string[][]; isOptional: boolean };
/** A words template matched so far: what each of its slots was read as. */
export interface TemplateMatch {
  said: Said[];
  mayMeanTheTable: boolean;
}
/** A formula read from words: its text, or its text with another one that may stand beside it or instead of it. */
export type FormulaOfWords = string | [formula: string, other: string, otherStands: 'onlyBeside' | 'alone'];
/** What the slots of a template are written as, with the place it is written in. */
export interface FormulaBuilder {
  where: FormulaWhere;
  call: (name: string, ...args: (Said | string)[]) => string;
}
/** Builds a formula from what the slots of a template were read as, or gives null when they do not make one. */
export type WordsRuleBuild = (said: Said[], builder: FormulaBuilder) => FormulaOfWords | null;
/** A words template, with what builds its formula. */
export type WordsRule = [template: string, build: WordsRuleBuild];
export type WordsReader = (reading: WordsReading) => FormulaOfWords[];
