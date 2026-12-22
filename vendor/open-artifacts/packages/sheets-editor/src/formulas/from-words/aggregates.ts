import type { Said } from './reading.ts';
/** A way of adding up or counting cells that words may name. */
export type Aggregate =
  | 'SUM'
  | 'TOTAL'
  | 'AVERAGE'
  | 'COUNT'
  | 'HOW_MANY'
  | 'MIN'
  | 'MAX'
  | 'LOWEST'
  | 'HIGHEST'
  | 'SMALLEST'
  | 'LARGEST'
  | 'MEDIAN'
  | 'MODE'
  | 'STDEV'
  | 'VAR'
  | 'STDEVP'
  | 'VARP';
/** A condition read from words: which cells it judges (null for the cells aggregated), how, and against what. */
export interface ConditionSaid {
  judged: Said | null;
  comparison: string;
  value: Said;
  isMarked: boolean;
  isBegunLoosely?: boolean;
}
/** Conditions read from where they start, and the piece after them. */
type ConditionReading = [conditions: ConditionSaid[], end: number];
/** A phrase's key and its words, or, once found, its key and the piece after it. */
type KeyedPhrase = [key: string, words: string[]];
type PhraseFound = [key: string, end: number];
/** A condition as a criterion of a conditional function: the cells judged, the criterion, and other spellings of its text. */
export type Criterion = [judged: Said, criterion: string, otherSpellings?: string[]];
export const MONTH_NAME_PATTERN =
  /^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)$/;
export const YEAR_NUMBER_PATTERN = /^(?:19|20)\d\d$/;
export const PERIOD_WORD_PATTERN =
  /^(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|q[1-4]|[1-4]q\d*|h[12]|[12]h\d*|fy\d*|w(?:ee)?ks?\d*|c?w\d+|months?|quarters?|years?|spring|summer|fall|autumn|winter|today|yesterday|tomorrow|(?:19|20)\d\d)$/;
export const namesAPeriod = (text: string): boolean =>
  text.split(/[^\p{L}\p{N}]+/u).some((word) => MONTH_NAME_PATTERN.test(word) || PERIOD_WORD_PATTERN.test(word));
