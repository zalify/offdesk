import type { DecimalSignName } from '@openartifactsai/sheets-core';
import type { CatalogFunction } from './function-catalog.ts';
import { formulaArgumentSeparator } from '../format/number-signs.ts';
import { describeFunction, describedArgumentAt } from './function-help.ts';
import { endOfTableColumnBrackets, upperCaseAsciiLetters } from './tokenizer.ts';
import type { WorkbookReads } from '../model/workbook.ts';
export type WordTokenKind = 'operand' | 'call' | 'word' | 'close' | 'sign';
/** A piece of a formula read for words: a word is a run of letters that names nothing a formula knows. */
export interface WordToken {
  kind: WordTokenKind;
  text: string;
  isAfterSpace: boolean;
}
export function endOfQuotedWord(text: string, start: number): number | null {
  let quote = text[start];
  let position = start + 1;
  while (position < text.length)
    if (text[position] !== quote) position += 1;
    else if (text[position + 1] === quote) position += 2;
    else return position + 1;
  return null;
}
export function tokenizeFormulaWords(text: string): WordToken[] {
  let tokens: WordToken[] = [];
  let position = 0;
  let isAfterSpace = false;
  let takeMatch = (pattern: RegExp) => {
    pattern.lastIndex = position;
    let match = pattern.exec(text)?.[0] ?? null;
    if (match !== null) position += match.length;
    return match;
  };
  let matchesHere = (pattern: RegExp) => ((pattern.lastIndex = position), pattern.test(text));
  let pushToken = (kind: WordTokenKind, tokenText: string) => {
    tokens.push({
      kind,
      text: tokenText,
      isAfterSpace,
    });
    isAfterSpace = false;
  };
  let takeSheetBang = () => {
    let before = position;
    position = endOfTableColumnBrackets(text, position);
    if (position > before) return true;
    if (text[position] !== '!' || text[position + 1] === '=') return false;
    position += 1;
    takeMatch(WORD_NAME_AT);
    return true;
  };
  while (position < text.length) {
    if (takeMatch(WORD_SPACES_AT) !== null) {
      isAfterSpace = true;
      continue;
    }
    let tokenStart = position;
    if (text[position] === '"' || text[position] === "'") {
      position = endOfQuotedWord(text, position) ?? text.length;
      if (text[tokenStart] === "'") takeSheetBang();
      pushToken('operand', text.slice(tokenStart, position));
      continue;
    }
    let nameMatch = takeMatch(WORD_NAME_AT);
    if (nameMatch !== null) {
      if (takeSheetBang()) pushToken('operand', text.slice(tokenStart, position));
      else if (matchesHere(WORD_CALL_BRACKET_AT)) pushToken('call', nameMatch);
      else {
        let isWord = nameMatch.length > 1 && LETTERS_ONLY_WORD.test(nameMatch) && !BOOLEAN_WORD.test(nameMatch);
        pushToken(isWord ? 'word' : 'operand', nameMatch);
      }
      continue;
    }
    position = endOfTableColumnBrackets(text, position);
    if (position > tokenStart) {
      pushToken('operand', text.slice(tokenStart, position));
      continue;
    }
    let numberOrError = takeMatch(WORD_NUMBER_AT) ?? takeMatch(WORD_ERROR_AT);
    if (numberOrError !== null) {
      pushToken('operand', numberOrError);
      continue;
    }
    position += 1;
    pushToken(text[tokenStart] === ')' ? 'close' : 'sign', text.slice(tokenStart, position));
  }
  return tokens;
}
export function hasSpaceBetweenOperands(formula: string): boolean {
  let tokens = tokenizeFormulaWords(formula.slice(1));
  return tokens.some((token, tokenIndex) => isSpaceBetweenOperands(tokens[tokenIndex - 1], token));
}
/** The words written where a function takes a name (as `LET` and `LAMBDA` do), which the formula declares. */
export function namesDeclaredInNameArguments(tokens: readonly WordToken[], decimalSign: DecimalSignName): Set<string> {
  let isSign = (candidate: WordToken | undefined, sign: string) => candidate?.kind === 'sign' && candidate.text === sign;
  let argumentSeparator = formulaArgumentSeparator(decimalSign);
  let declaredNames = new Set<string>();
  let openCalls: { called: CatalogFunction | null; argumentAt: number }[] = [];
  let isInArrayLiteral = false;
  for (let [tokenIndex, token] of tokens.entries()) {
    let [previousToken, nextToken, innermostCall] = [tokens[tokenIndex - 1], tokens[tokenIndex + 1], openCalls.at(-1)];
    if (isSign(token, '{') || isSign(token, '}')) isInArrayLiteral = token.text === '{';
    if (isInArrayLiteral) continue;
    if (token.kind === 'close') openCalls.pop();
    else if (isSign(token, '('))
      openCalls.push({
        called: previousToken?.kind === 'call' ? describeFunction(upperCaseAsciiLetters(previousToken.text)) : null,
        argumentAt: 0,
      });
    else if (isSign(token, argumentSeparator) && innermostCall !== undefined) innermostCall.argumentAt += 1;
    if (
      !(
        token.kind === 'word' &&
        (isSign(previousToken, '(') || isSign(previousToken, argumentSeparator)) &&
        (nextToken === undefined || isSign(nextToken, argumentSeparator))
      ) ||
      innermostCall === undefined ||
      innermostCall.called === null
    )
      continue;
    if (describedArgumentAt(innermostCall.called, innermostCall.argumentAt, null)?.takes === 'aName') declaredNames.add(token.text);
  }
  return declaredNames;
}
export function formulaReadsAsWords(formula: string, sheetNames: readonly string[], decimalSign: DecimalSignName): boolean {
  if (!formula.startsWith('=')) return false;
  let tokens = tokenizeFormulaWords(formula.slice(1));
  let declaredNames = namesDeclaredInNameArguments(tokens, decimalSign);
  return tokens.some((token, tokenIndex) => {
    let previousToken = tokens[tokenIndex - 1];
    if (isSpaceBetweenOperands(previousToken, token) && (previousToken.kind === 'word' || token.kind === 'word')) return true;
    return (
      token.kind === 'word' &&
      SCRIPT_WITHOUT_SPACES.test(token.text) &&
      ![...sheetNames, ...declaredNames].some((knownName) => knownName.startsWith(token.text))
    );
  });
}
export const WORD_SPACES_AT = /[ \t\n\r]+/y;
export const WORD_NAME_AT = /[$\p{L}_][\p{L}\p{M}\p{N}_.$]*(?:['’][\p{L}\p{M}]+)*/uy;
export const WORD_NUMBER_AT = /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?%*/y;
export const WORD_ERROR_AT = /#[\w/]+[!?]?/y;
export const WORD_CALL_BRACKET_AT = /[ \t\n\r]*\(/y;
export const LETTERS_ONLY_WORD = /^\p{L}[\p{L}\p{M}]*(?:['’][\p{L}\p{M}]+)*$/u;
export const BOOLEAN_WORD = /^(?:true|false)$/i;
export const SCRIPT_WITHOUT_SPACES =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
export const KINDS_BEFORE_SPACE = new Set<WordTokenKind>(['word', 'operand', 'close']);
export const KINDS_AFTER_SPACE = new Set<WordTokenKind>(['word', 'operand', 'call']);
export const isSpaceBetweenOperands = (previousToken: WordToken | undefined, token: WordToken): boolean =>
  previousToken !== undefined && token.isAfterSpace && KINDS_BEFORE_SPACE.has(previousToken.kind) && KINDS_AFTER_SPACE.has(token.kind);
/** The names a formula's words may name as a whole: sheets' and named ranges'. */
export const namesOfSheetsAndRanges = (reads: Pick<WorkbookReads, 'listSheets' | 'namedRanges'>): string[] => [
  ...reads.listSheets().map(({ name }) => name),
  ...reads.namedRanges().map(({ namedRange }) => namedRange.name),
];

export const FULL_WIDTH_PATTERN = /[\u3000\uff01-\uffee]+/gu;

export const MARKS_AFTER_LETTERS_PATTERN =
  /(^|[^\p{L}\p{M}]|[\p{sc=Latn}\p{sc=Grek}\p{sc=Cyrl}\p{sc=Arab}\p{sc=Hebr}\p{sc=Zyyy}])\p{M}+/gu;

export const foldWordForMatch = (word: string): string =>
  word
    .replaceAll(FULL_WIDTH_PATTERN, (fullWidth) => fullWidth.normalize('NFKC'))
    .normalize('NFD')
    .replaceAll(MARKS_AFTER_LETTERS_PATTERN, '$1')
    .normalize('NFC')
    .toLowerCase()
    .replaceAll('’', "'")
    .replaceAll(/[\u00a0\u202f]/gu, ' ')
    .trim();

export const NO_SPACE_SCRIPT = String.raw`[\p{sc=Hani}\p{sc=Hira}\p{sc=Kana}ー\p{sc=Hang}\p{sc=Thai}\p{sc=Laoo}\p{sc=Khmr}\p{sc=Mymr}]`;

export const NO_SPACE_SCRIPT_PATTERN = new RegExp(NO_SPACE_SCRIPT, 'u');

export const LATIN_OR_DIGIT = String.raw`[\p{sc=Latn}0-9]`;

export const WORD_SPLIT_PATTERN = new RegExp(
  String.raw`[^\p{L}\p{M}\p{N}']+|(?<=${NO_SPACE_SCRIPT})(?=${LATIN_OR_DIGIT})|(?<=${LATIN_OR_DIGIT})(?=${NO_SPACE_SCRIPT})`,
  'u',
);

export const isNoSpaceScript = (text: string): boolean => NO_SPACE_SCRIPT_PATTERN.test(text);

export const doesWordMatch = (word: string, typed: string): boolean => (isNoSpaceScript(typed) ? word.includes(typed) : word.startsWith(typed));

export const textWordsOf = (text: string): string[] => text.split(WORD_SPLIT_PATTERN).filter((word) => word !== '');

export const widthOfWords = (text: string): number => text.length + (text.match(/[\p{sc=Hani}가-힣]/gu)?.length ?? 0);
