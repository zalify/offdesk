import type { ColumnId, ValueContents } from '@openartifactsai/sheets-core';
import type { ColumnHolds, TableHolds } from '../state/initial-state.ts';
import type { TypedWord } from './tokens.ts';
import type { SignsOfNumbers } from '../model/workbook.ts';
import type { SortKeyOfColumn } from '../state/event-reducer.ts';
import type { ConditionRead } from './conditions.ts';
import type { AsksOfColumn, ConditionReadForColumn, TestRead } from './read-filter.ts';
import { splitIntoWords, plainWordsOf, wordsMatchAt, NO_WORD_TOKEN, isSymbolForNotOrIs, isWordOrItsPlural } from './tokens.ts';
import { COMMAND_WORDS, FILTER_FILLER_WORDS, EQUALS_WORDS, SHOW_VERBS, NEGATING_WORDS, BLANK_WORDS, QUESTION_FILLER_WORDS, LIST_JOINERS, TASK_NOUNS, WORDS_AFTER_COLUMN_NAME, UNASSIGNED_PHRASES, FILLED_WORDS, DATE_CONDITION_WORDS, NUMBER_CONDITION_WORDS, TEXT_TEST_WORDS, LARGEST_SMALLEST_WORDS, CHECKED_RULE_WORDS, UNCHECKED_WORDS, WORDS_NOT_TAKEN_AS_VALUES, wordSetWith, SORT_BY_PHRASES, FIRST_PERSON_WORDS, SET_STATE_WORDS, ALL_WORDS, NONE_OR_ANY_WORDS, NOT_VERBS, RECORD_NOUNS, TABLE_SUBJECT_NOUNS, LINKING_VERBS, DUE_WORDS, RANK_WORDS } from './vocabulary.ts';
import { valuesOfUserInColumn, isPeopleColumn, measureOfColumn } from './column-holds.ts';
import {
  testPhraseWordCountAt,
  columnComparisonAt,
  startsNumberComparisonAt,
  readTextCondition,
  readCellTestCondition,
  readMeasureCondition,
  readEqualsNumberCondition,
} from './conditions.ts';
import { sortDirectionAt, numbersOfCondition } from './read-filter.ts';
import { saysOverdueAt, isMonthName } from './dates.ts';
import { dateToSerial } from '../model/date-serials.ts';
import { columnNameWords } from './numbers.ts';
/** A column, or a part of its name, as words may name it. */
export interface WordsBeingRead {
  typed: string;
  table: TableHolds;
  words: readonly TypedWord[];
  today: string | null;
  given: ColumnHolds | null;
}
export interface CheckboxWordsRead {
  next: number;
  notBefore: TypedWord | undefined;
  said: TypedWord;
  isOfBoxes: boolean;
  isNoOfEither: boolean;
}
export interface CheckboxColumnNamed {
  column: ColumnHolds;
  wordCount: number;
  denied: TypedWord | undefined;
}
export interface NumberPartsRead {
  notPlaced: TypedWord[];
  areSomeLeftAsTheyStand: boolean;
  hasDecimalComma: boolean;
}
export interface ColumnNamed {
  column: ColumnHolds;
  /** The plain words of the name or of the part. */
  name: string[];
  wordCount: number;
  isPart: boolean;
  /** How far a lookup has to reach for the name to count: a name that is also a word, or a part that may name values, only counts when asked for. */
  countsFrom: ColumnNameCounting;
}
/** Which column names a lookup counts, from only the sure ones to every one. */
export type ColumnNameCounting = 'sureOnes' | 'evenAWord' | 'evenIfUnsure' | 'never';
/** Words that name values of a column, before it is known how they may be read. */
interface WordsForValues {
  words: string[];
  values: (ValueContents | null)[];
  userId?: string | null;
  isFirstName?: boolean;
}
/** Words that name values of a column. */
export interface ValueLabel {
  words: string[];
  values: (ValueContents | null)[];
  /** The words name the values only after the column's name. */
  needsHeader: boolean;
  isFirstName: boolean;
  /** The words may be a part of longer words that name something else. */
  mayMeanMore: boolean | 'unlessTypedPlainly';
}
/** Which columns to look for named values in: `only` that one, or every column of few values and `rather` this one. */
export interface ValueLookup {
  only: ColumnHolds | null;
  rather: ColumnHolds | null;
  wholeLabelsOnly?: boolean;
}
/** Values of a column named by the words at a place. */
export interface ValueNamed {
  column: ColumnHolds;
  values: (ValueContents | null)[];
  wordCount: number;
  isFirstName: boolean;
  mayMeanMore: boolean | 'unlessTypedPlainly';
  isExact: boolean;
}
export function nameWordsWithBreaks(name: string): string[] {
  let words = splitIntoWords(name);
  let plainWords = words.map(({ plain }) => plain);
  if (/[-!=:<>≠'’"“”([….]/.test(name))
    breaksAllowedInNameCache.set(
      plainWords,
      new Set<number>(words.flatMap(({ at }) => (isWordBreakAt(words, at, at === 0) ? [at] : []))),
    );
  return plainWords;
}
export function columnNamesOf(columns: ColumnHolds[]): ColumnNamed[] {
  let cached = columnNamesCache.get(columns);
  if (cached !== undefined) return cached;
  let names = columns.flatMap((column): ColumnNamed[] => {
    let nameWords = nameWordsWithBreaks(column.name ?? '');
    let [firstWord, ...otherWords] = nameWords;
    if (firstWord === undefined) return [];
    let isAWord = otherWords.length === 0 && COMMAND_WORDS.has(firstWord);
    let isPassedOver = FILTER_FILLER_WORDS.has(firstWord) && !EQUALS_WORDS.has(firstWord) && !SHOW_VERBS.has(firstWord);
    let countsFrom: ColumnNameCounting = !isAWord ? 'sureOnes' : isPassedOver ? 'evenAWord' : 'never';
    return [
      {
        column,
        name: nameWords,
        wordCount: nameWords.length,
        isPart: false,
        countsFrom,
      },
    ];
  });
  columnNamesCache.set(columns, names);
  return names;
}
export function isAbbreviationOf(short: string, long: string): boolean {
  if (short.length < 2 || short.length >= long.length || short[0] !== long[0]) return false;
  let matched = 0;
  for (let letter of long) if (letter === short[matched]) matched += 1;
  return matched === short.length;
}
export function columnNamePartsOf(columns: ColumnHolds[]): ColumnNamed[] {
  let cached = columnNamePartsCache.get(columns);
  if (cached !== undefined) return cached;
  let parts = new Map<string, ColumnNamed | null>();
  let valueWords = new Set<string>(
    columns
      .filter(isColumnOfFewValues)
      .flatMap((column) => valueLabelsOf(column).flatMap(({ words }) => words)),
  );
  for (let nameEntry of columnNamesOf(columns)) {
    if (nameEntry.name.length > MOST_NAME_WORDS) continue;
    if (nameEntry.name.some((word) => NEGATING_WORDS.has(word) || NEGATING_PREFIXES.has(word) || BLANK_WORDS.has(word))) continue;
    let bracketWords = new Set<string>(((nameEntry.column.name ?? '').match(/\([^()]*\)/g) ?? []).flatMap(plainWordsOf));
    let tellingWords = nameEntry.name.filter(
      (word) => isTellingNameWord(word) && !bracketWords.has(word) && !ESTIMATE_WORDS.has(word),
    );
    let partTexts = new Set<string>();
    for (let partStart = 0; partStart < nameEntry.name.length; partStart += 1)
      for (let partEnd = partStart + 1; partEnd <= nameEntry.name.length; partEnd += 1) {
        let slice = nameEntry.name.slice(partStart, partEnd);
        if (!isTellingNameWord(slice[0] ?? '') || !isTellingNameWord(slice.at(-1) ?? '')) continue;
        if (tellingWords.every((word) => slice.includes(word))) partTexts.add(slice.join(' '));
      }
    for (let partText of partTexts) {
      let partWords = partText.split(' ');
      let countsFrom: ColumnNameCounting =
        ((partWords.length === 1 && QUESTION_FILLER_WORDS.has(partText)) || partWords.some((word) => valueWords.has(word))) &&
        nameEntry.countsFrom !== 'never'
          ? 'evenIfUnsure'
          : nameEntry.countsFrom;
      let partEntry = {
        ...nameEntry,
        name: partWords,
        wordCount: partWords.length,
        isPart: true,
        countsFrom,
      };
      parts.set(partText, parts.has(partText) ? null : partEntry);
    }
  }
  for (let [partText, partEntry] of parts)
    if (
      partEntry !== null &&
      columnNamesOf(columns).some(
        ({ column, name }) =>
          column !== partEntry.column && partEntry.name.every((word) => isNameAlike(name, word)),
      )
    )
      parts.set(partText, null);
  let [dateName, ...otherDateNames] = columnNamesOf(columns).filter(({ column }) => column.kind === 'date');
  if (dateName !== undefined && otherDateNames.length === 0 && !columns.some(looksLikeDateColumn))
    parts.set('date', {
      ...dateName,
      name: ['date'],
      wordCount: 1,
      isPart: true,
    });
  let found = [...parts.values()].filter((partEntry) => partEntry !== null);
  columnNamePartsCache.set(columns, found);
  return found;
}
export function columnNamesByStart(columns: ColumnHolds[]): Map<string, ColumnNamed[]> {
  let cached = columnNamesByStartCache.get(columns);
  if (cached !== undefined) return cached;
  let byStart = new Map<string, ColumnNamed[]>();
  for (let columnName of [...columnNamesOf(columns), ...columnNamePartsOf(columns)]) {
    let start = (columnName.name[0] ?? '').slice(0, 2);
    let sameStart = byStart.get(start);
    if (sameStart === undefined) byStart.set(start, [columnName]);
    else sameStart.push(columnName);
  }
  columnNamesByStartCache.set(columns, byStart);
  return byStart;
}
export function columnNamedAt(
  { columns }: Pick<TableHolds, 'columns'>,
  words: readonly TypedWord[],
  at: number,
  countingFrom: ColumnNameCounting = 'sureOnes',
): ColumnNamed | null {
  let sameStart = (columnNamesByStart(columns).get((words[at]?.plain ?? '').slice(0, 2)) ?? []).filter(
    ({ countsFrom }) => COUNTS_FROM_RANK[countsFrom] <= COUNTS_FROM_RANK[countingFrom],
  );
  if (sameStart.length === 0) return null;
  let [wholeNames, partNames] = [
    sameStart.filter(({ isPart }) => !isPart),
    sameStart.filter(({ isPart }) => isPart),
  ];
  let pickLongest = (named: ColumnNamed[]): ColumnNamed | null => {
    let mostWords = Math.max(...named.map(({ wordCount }) => wordCount));
    let [longest, ...othersAsLong] = named.filter(({ wordCount }) => wordCount === mostWords);
    return othersAsLong.length === 0 ? (longest ?? null) : null;
  };
  let matchingWholeNames = wholeNames.filter(({ name }) => nameMatchesAt(words, at, name));
  if (matchingWholeNames.length > 0) return pickLongest(matchingWholeNames);
  let isUnbrokenName = ({ name }: ColumnNamed): boolean => {
    let lastPlain = words[at + name.length - 1]?.plain ?? '';
    return (
      wordsMatchAt(words, at, name.slice(0, -1)) &&
      lastPlain.length >= LEAST_LETTERS_TO_COMPLETE_NAME &&
      !COMMAND_WORDS.has(lastPlain) &&
      name.at(-1)?.startsWith(lastPlain) === true &&
      isUnbrokenAt(words, at, name)
    );
  };
  let candidates = [
    ...wholeNames.filter(isUnbrokenName),
    ...partNames.filter(({ name }) => nameMatchesAt(words, at, name)),
  ];
  if (candidates.length > 0) return pickLongest(candidates);
  return pickLongest(partNames.filter(isUnbrokenName));
}
export function cachedPerObject<Key extends object, Value>(compute: (key: Key) => Value): (key: Key) => Value {
  let cache = new WeakMap<Key, Value>();
  return (key: Key) => {
    let value = cache.get(key) ?? compute(key);
    if (!cache.has(key)) cache.set(key, value);
    return value;
  };
}
export function isSingleWordValueOf(column: ColumnHolds, word: string): boolean {
  let singleWords = singleWordValuesOf(column);
  return singleWords.has(word) || singleWords.has(`${word}s`) || (word.endsWith('s') && singleWords.has(word.slice(0, -1)));
}
export function valueLabelsOf(column: ColumnHolds): ValueLabel[] {
  let cached = valueLabelsCache.get(column);
  if (cached !== undefined) return cached;
  let valueLabels = column.values.flatMap(({ value, userId }) => {
    if (value === null || value.kind === 'error' || value.kind === 'boolean') return [];
    let values = userId === null ? [value] : valuesOfUserInColumn(column, userId);
    return [
      {
        words: nameWordsWithBreaks(String(value.value)),
        values,
        userId,
      },
    ];
  });
  let valueTexts = new Set<string>(valueLabels.map(({ words }) => words.join(' ')));
  let dropdownLabels = (column.optionsOfDropdown ?? []).flatMap((option) => {
    let words = nameWordsWithBreaks(option);
    let optionValue: ValueContents = {
      kind: 'text',
      value: option,
    };
    return valueTexts.has(words.join(' '))
      ? []
      : [
          {
            words,
            values: [optionValue],
          },
        ];
  });
  let wordCounts = new Map<string, number>();
  for (let { words } of [...valueLabels, ...dropdownLabels])
    for (let word of words) wordCounts.set(word, (wordCounts.get(word) ?? 0) + 1);
  let firstNameLabels = valueLabels.flatMap(
    ({ words: [firstWord = '', ...moreWords], values, userId }) => {
      if (userId === null || moreWords.length === 0 || !/^\p{L}{2,}$/u.test(firstWord)) return [];
      let forms = pluralFormsOf(firstWord);
      return !forms.some((form) => COMMAND_WORD_SETS.some((wordSet) => wordSet.has(form))) &&
        forms.reduce((sum, form) => sum + (wordCounts.get(form) ?? 0), 0) === 1
        ? [
            {
              words: [firstWord],
              values,
              isFirstName: true,
            },
          ]
        : [];
    },
  );
  let isPlainText = column.kind === 'text' && !isColumnOfFewValues(column);
  let allLabels: WordsForValues[] = [...valueLabels, ...dropdownLabels, ...firstNameLabels];
  let innerPhrases = new Set<string>();
  let phrasesBeforeSignedEnd = new Set<string>();
  for (let { words, values } of isPeopleColumn(column) || measureOfColumn(column) !== null ? [] : allLabels) {
    let endsInSignedNumber = /\d[-+−]+$/.test(String(values[0]?.value ?? ''));
    if (words.length < 2 || words.length > MOST_NAME_WORDS || NEGATING_WORDS.has(words[0] ?? '') || words.includes(',')) continue;
    for (let from = 0; from < words.length; from += 1)
      for (let to = from + 1; to <= words.length && to - from < words.length; to += 1)
        (endsInSignedNumber && from === 0 && to === words.length - 1 ? phrasesBeforeSignedEnd : innerPhrases).add(words.slice(from, to).join(' '));
  }
  let isLabelText = (text: string): boolean =>
    valueTexts.has(text) || dropdownLabels.some(({ words }) => words.join(' ') === text);
  let isListOfLabels = (words: string[]): boolean =>
    words.some((word) => LIST_JOINERS.has(word)) &&
    words
      .map((word) => (LIST_JOINERS.has(word) ? '|' : word))
      .join(' ')
      .split(' | ')
      .every(isLabelText);
  let labels = (isPlainText ? [] : allLabels).flatMap(({ words, values, isFirstName = false }): ValueLabel[] => {
    let [firstWord, ...otherWords] = words;
    if (firstWord === undefined || values.length === 0 || words.includes(',') || (otherWords.length > 1 && isListOfLabels(words))) return [];
    let needsHeaderIfAlone =
      firstWord.length === 1 || COMMAND_WORDS.has(firstWord) || TASK_NOUNS.has(firstWord) || /^-?[\d.]+$/.test(firstWord);
    let mayMeanMore: boolean | 'unlessTypedPlainly' =
      (otherWords.length > 1 && words.some((word) => LIST_JOINERS.has(word))) ||
      (innerPhrases.size > 0 && innerPhrases.has(words.join(' '))) ||
      (phrasesBeforeSignedEnd.has(words.join(' ')) && 'unlessTypedPlainly');
    return [
      {
        words,
        values,
        needsHeader: otherWords.length === 0 && needsHeaderIfAlone,
        isFirstName,
        mayMeanMore,
      },
    ];
  });
  valueLabelsCache.set(column, labels);
  return labels;
}
export function valuesNamedAt(holds: TableHolds, words: readonly TypedWord[], at: number, lookup: ValueLookup): ValueNamed[] {
  let byWords = valuesNamedCache.get(holds) ?? new WeakMap<readonly TypedWord[], Map<string, ValueNamed[]>>();
  valuesNamedCache.set(holds, byWords);
  let byKey = byWords.get(words) ?? new Map<string, ValueNamed[]>();
  byWords.set(words, byKey);
  let key = [at, lookup.only?.c, lookup.rather?.c, lookup.wholeLabelsOnly === true].join('|');
  let found = byKey.get(key) ?? findValuesNamedAt(holds, words, at, lookup);
  byKey.set(key, found);
  return found;
}
export function findValuesNamedAt(
  holds: TableHolds,
  words: readonly TypedWord[],
  at: number,
  { only, rather, wholeLabelsOnly }: ValueLookup,
): ValueNamed[] {
  let longest: ValueNamed[] = [];
  let columns =
    only === null ? holds.columns.filter((column) => isColumnOfFewValues(column) || column === rather) : [only];
  for (let column of columns)
    for (let { words: labelWords, values, needsHeader, isFirstName, mayMeanMore } of valueLabelsOf(
      column,
    )) {
      if ((needsHeader && column !== only && column !== rather) || !nameMatchesAt(words, at, labelWords)) continue;
      if (isFirstName && (wholeLabelsOnly === true || words[at]?.isInQuotes === true)) continue;
      let longestWordCount = longest[0]?.wordCount ?? 0;
      let found = {
        column,
        values,
        wordCount: labelWords.length,
        isFirstName,
        mayMeanMore,
        isExact: words[at + labelWords.length - 1]?.plain === labelWords.at(-1),
      };
      if (labelWords.length > longestWordCount) longest = [found];
      else if (labelWords.length === longestWordCount) longest = [...longest, found];
    }
  let notFirstNames = longest.filter(({ isFirstName }) => !isFirstName);
  let preferred = notFirstNames.length > 0 ? notFirstNames : longest;
  return preferred.filter(
    (found) => found.isExact || !preferred.some((other) => other.isExact && other.column === found.column),
  );
}
export function valueNamedAt(holds: TableHolds, words: readonly TypedWord[], at: number, lookup: ValueLookup): ValueNamed | null {
  let found = valuesNamedAt(holds, words, at, lookup);
  let [first, ...others] = found;
  if (first === undefined || others.length === 0) return first ?? null;
  let columnNamedAfter = columnNamedBeforeValueAt(holds, words, at + first.wordCount);
  let foundInRather = found.find(({ column }) => column === lookup.rather);
  let isRatherInexact = foundInRather?.isExact === false && found.some(({ isExact }) => isExact);
  return found.find(({ column }) => column === columnNamedAfter) ?? (isRatherInexact ? null : (foundInRather ?? null));
}
export function columnNamedBeforeValueAt(holds: TableHolds, words: readonly TypedWord[], at: number): ColumnHolds | null {
  let named = columnNamedAt(holds, words, at);
  if (named === null || isOnlyTextColumn(holds, named.column)) return null;
  let [firstNameWord, ...otherNameWords] = plainWordsOf(named.column.name ?? '');
  if (otherNameWords.length === 0 && TASK_NOUNS.has(firstNameWord ?? '')) return null;
  let afterName = at + named.wordCount;
  return WORDS_AFTER_COLUMN_NAME.has(words[afterName]?.plain ?? '') ||
    (isPeopleColumn(named.column) && unassignedPhraseLengthAt(words, afterName) > 0) ||
    valueNamedAt(holds, words, afterName, {
      only: named.column,
      rather: null,
    }) !== null
    ? null
    : named.column;
}

export function isSortPhraseAt({ table, words }: WordsBeingRead, at: number): boolean {
  let phrase = SORT_BY_PHRASES.find((sortByPhrase) => wordsMatchAt(words, at, sortByPhrase));
  return phrase !== void 0 && columnNamedAt(table, words, at + phrase.length, 'evenIfUnsure') !== null;
}

export function isColumnConditionAt(being: WordsBeingRead, at: number): boolean {
  let { table, words } = being,
    named = columnNamedAt(table, words, at, 'evenAWord');
  if (named === null) return !1;
  let testAt = at + named.wordCount;
  while (EQUALS_WORDS.has(words[testAt]?.plain ?? '')) testAt += 1;
  return (
    testPhraseWordCountAt(words, testAt) > 0 ||
    columnComparisonAt(words, testAt, named.column) !== null ||
    sortDirectionAt(words, testAt, named.column) !== void 0 ||
    (columnNamedAt(table, words, at) !== null && valueOrMeasureAt(being, named.column, testAt) !== null)
  );
}

export function isListGoingOnAt(being: WordsBeingRead, at: number): boolean {
  let { table, words } = being,
    { plain } = words[at] ?? NO_WORD_TOKEN;
  if (plain === ',' || isColumnConditionAt(being, at)) return !0;
  let nextAt = at + 1;
  return (
    LIST_JOINERS.has(plain) &&
    (isColumnConditionAt(being, nextAt) ||
      valueNamedAt(table, words, nextAt, {
        only: null,
        rather: null,
        wholeLabelsOnly: !0,
      }) !== null)
  );
}

export function isEndOfColumnWords({ table, words }: WordsBeingRead, at: number): boolean {
  let plainWords = words.slice(at).map(({ plain }) => plain),
    lastPlain = plainWords.at(-1);
  if (lastPlain === void 0) return !0;
  return [
    ...columnNamesOf(table.columns).map(({ name }) => name),
    ...table.columns.filter(isColumnOfFewValues).flatMap((column) => valueLabelsOf(column).map((label) => label.words)),
  ].some(
    (nameWords) =>
      nameWords.length >= plainWords.length &&
      plainWords.slice(0, -1).every((plain, index) => plain === nameWords[index]) &&
      nameWords[plainWords.length - 1]?.startsWith(lastPlain) === !0,
  );
}

export function doesSentenceEndAt(being: WordsBeingRead, at: number, isQuoted: boolean): boolean {
  let { typed, table, words } = being,
    { plain } = words[at] ?? NO_WORD_TOKEN;
  if (plain === 'or' || plain === 'but' || NEGATING_WORDS.has(plain) || FIRST_PERSON_WORDS.has(plain)) return !0;
  if (startsNumberComparisonAt(words, at) || isSortPhraseAt(being, at)) return !0;
  if (LARGEST_SMALLEST_WORDS.has(plain) && /^\d/.test(words[at + 1]?.plain ?? '')) return !0;
  if (LIST_JOINERS.has(plain) && (columnNamedAt(table, words, at + 1, 'evenAWord') !== null || isEndOfColumnWords(being, at + 1)))
    return !0;
  return at === words.length - 1 && !/\s$/.test(typed) && !isQuoted && 'and'.startsWith(plain);
}

export function conditionOfColumnAt(being: WordsBeingRead, column: ColumnHolds, at: number): ConditionRead | null {
  let { table, words, given } = being;
  if (column.kind === 'checkbox') return null;
  let comparison = columnComparisonAt(words, at, column),
    testWordCount = Math.max(testPhraseWordCountAt(words, at), comparison?.wordCount ?? 0);
  for (let wordAt = at; wordAt < at + testWordCount; wordAt += 1)
    if (
      columnNamedAt(table, words, wordAt) !== null ||
      valuesNamedAt(table, words, wordAt, {
        only: given,
        rather: null,
        wholeLabelsOnly: !0,
      }).length > 0
    )
      return null;
  let { plain } = words[at] ?? NO_WORD_TOKEN,
    isNotText =
      testWordCount === 0 &&
      (!/^\p{L}/u.test(plain) ||
        [COMMAND_WORDS, BLANK_WORDS, FILLED_WORDS, TASK_NOUNS, NUMBER_CONDITION_WORDS, DATE_CONDITION_WORDS].some(
          (wordSet) => wordSet.has(plain) && !SET_STATE_WORDS.has(plain),
        ) ||
        columnNamedAt(table, words, at, 'evenAWord')?.isPart === !1 ||
        valuesNamedAt(table, words, at, {
          only: given,
          rather: null,
          wholeLabelsOnly: !0,
        }).length > 0),
    test =
      (measureOfColumn(column) !== null || isNotText
        ? null
        : readTextCondition(
            words,
            at,
            (textAt: number) => isListGoingOnAt(being, textAt),
            (textAt: number, isQuoted: boolean) => doesSentenceEndAt(being, textAt, isQuoted),
          )) ?? readCellTestCondition(words, at);
  if (test !== null) return test;
  let otherColumn = comparison === null ? null : columnNamedAt(table, words, at + comparison.wordCount, 'evenIfUnsure');
  if (comparison === null || otherColumn === null || otherColumn.column === column) return null;
  if (measureOfColumn(otherColumn.column) !== measureOfColumn(column)) return null;
  return {
    condition: {
      kind: 'numberIs',
      comparison: comparison.meant,
      operand: {
        kind: 'sameRowInColumn',
        c: otherColumn.column.c,
      },
    },
    wordCount: comparison.wordCount + otherColumn.wordCount,
  };
}

export function valueOrMeasureAt(being: WordsBeingRead, column: ColumnHolds, at: number): TestRead | null {
  let { table, words, today, given } = being,
    condition = readMeasureCondition(words, at, column, today);
  if (condition !== null)
    return {
      kind: 'condition',
      ...condition,
    };
  let valueNamed = valueNamedAt(table, words, at, {
    only: column,
    rather: null,
  });
  if (valueNamed !== null)
    return {
      kind: 'values',
      values: valueNamed.values,
      wordCount: valueNamed.wordCount,
    };
  if (given === null && wordsMatchAt(words, at, ['set', 'to']) && words[at]?.isInQuotes !== !0) {
    let setToTest = valueOrMeasureAt(being, column, at + 2);
    if (setToTest !== null)
      return {
        ...setToTest,
        wordCount: setToTest.wordCount + 2,
      };
    let setToValue = valueNamedAt(table, words, at + 1, {
      only: column,
      rather: null,
    });
    if (setToValue !== null)
      return {
        kind: 'values',
        values: setToValue.values,
        wordCount: setToValue.wordCount + 1,
      };
    let isNegatedOrAll =
      [NEGATING_WORDS, ALL_WORDS].some((wordSet) => wordSet.has(words[at + 2]?.plain ?? '')) || words[at + 2]?.plain === 'anything';
    if (!isColumnOrValueAt(being, at + 1) && !isNegatedOrAll) return null;
  }
  let { plain } = words[at] ?? NO_WORD_TOKEN;
  if (FIRST_PERSON_WORDS.has(plain) && isPeopleColumn(column))
    return {
      kind: 'viewer',
      wordCount: 1,
    };
  let unassignedLength = isPeopleColumn(column) ? unassignedPhraseLengthAt(words, at) : 0;
  if (unassignedLength > 0)
    return {
      kind: 'values',
      values: blankValuesOfColumn(column),
      wordCount: unassignedLength,
    };
  let isSetState = SET_STATE_WORDS.has(plain) && (given !== null || words[at]?.isInQuotes === !0),
    isAnythingBut = plain === 'anything' && words[at + 1]?.plain === 'but',
    isBlankOrFilled = column.kind !== 'checkbox' && !isSetState && !isAnythingBut,
    blankValues = NONE_OR_ANY_WORDS.has(plain) ? blankValuesOfColumn(column) : [null];
  if (isBlankOrFilled && BLANK_WORDS.has(plain))
    return {
      kind: 'values',
      values: blankValues,
      wordCount: 1,
    };
  if (isBlankOrFilled && FILLED_WORDS.has(plain))
    return {
      kind: 'values',
      values: blankValues,
      wordCount: 1,
      isNot: !0,
    };
  let equalsNumber = readEqualsNumberCondition(words, at, column);
  return equalsNumber === null
    ? null
    : {
        kind: 'condition',
        ...equalsNumber,
      };
}

export function valueOrConditionAt(being: WordsBeingRead, column: ColumnHolds, at: number): TestRead | null {
  let { given } = being,
    test = valueOrMeasureAt(being, column, at);
  if (test !== null || given !== null) return test;
  let textTest = conditionOfColumnAt(being, column, at);
  return textTest === null
    ? null
    : {
        kind: 'condition',
        ...textTest,
      };
}

export function isMeasureLongerAt({ words, today }: WordsBeingRead, column: ColumnHolds, at: number, test: TestRead | null): boolean {
  if (test?.kind !== 'condition') return !1;
  let longerTest = readMeasureCondition(words, at, column, today);
  return longerTest?.wordCount === test.wordCount + 1 && JSON.stringify(longerTest.condition) !== JSON.stringify(test.condition);
}

export function numberConditionColumnAt({ table, words, today }: WordsBeingRead, at: number): ConditionReadForColumn | null {
  for (let column of table.columns) {
    let largest = measureOfColumn(column) === 'numbers' ? readMeasureCondition(words, at, column, today) : null,
      kind = largest?.condition?.kind;
    if (largest === null || (kind !== 'isAmongTheLargest' && kind !== 'isAmongTheSmallest')) continue;
    let afterLargest = at + largest.wordCount,
      byColumn = words[afterLargest]?.plain === 'by' ? columnNamedAt(table, words, afterLargest + 1) : null,
      wordAfter = words[afterLargest + 1 + (byColumn?.wordCount ?? 0)]?.plain;
    if (byColumn?.column === column && (wordAfter === void 0 || LIST_JOINERS.has(wordAfter)))
      return {
        ...largest,
        column,
        wordCount: largest.wordCount + 1 + byColumn.wordCount,
      };
  }
  return null;
}

export function sortedColumnAt(being: WordsBeingRead, at: number): ColumnNamed | null {
  let { table, words, today } = being,
    named = columnNamedAt(table, words, at, 'evenIfUnsure');
  if (named === null) return null;
  let testAt = at + named.wordCount;
  if (sortDirectionAt(words, testAt, named.column) !== void 0) return named;
  while (EQUALS_WORDS.has(words[testAt]?.plain ?? '')) testAt += 1;
  if (NEGATING_WORDS.has(words[testAt]?.plain ?? '') && conditionOfColumnAt(being, named.column, testAt) === null) testAt += 1;
  return conditionOfColumnAt(being, named.column, testAt) !== null ||
    (named.isPart && readMeasureCondition(words, testAt, named.column, today) !== null)
    ? named
    : null;
}

export function isUnassignedValueAt({ table, words }: WordsBeingRead, at: number): boolean {
  let nameAt = words[at]?.plain === 'to' ? at + 1 : at,
    valueNamed = valueNamedAt(table, words, nameAt, {
      only: null,
      rather: null,
    });
  return (
    FIRST_PERSON_WORDS.has(words[nameAt]?.plain ?? '') ||
    unassignedPhraseLengthAt(words, nameAt) > 0 ||
    (valueNamed !== null && isPeopleColumn(valueNamed.column))
  );
}

export function rangeColumnAt(being: WordsBeingRead, at: number): ColumnNamed | null {
  let { table, words } = being,
    named = columnNamedAt(table, words, at);
  if (named === null || named.column.kind === 'checkbox' || isOnlyTextColumn(table, named.column)) return null;
  let saysDate = named.column.kind === 'date' && words[at + named.wordCount]?.plain === 'date';
  return isColumnConditionAt(being, at)
    ? null
    : {
        ...named,
        wordCount: named.wordCount + Number(saysDate),
      };
}

export function checkboxRuleAt(being: WordsBeingRead, at: number): CheckboxWordsRead {
  let { table, words } = being,
    next = at;
  while (EQUALS_WORDS.has(words[next]?.plain ?? '')) next += 1;
  let hadEqualsWord = next > at,
    notBefore =
      NOT_VERBS.has(words[next]?.plain ?? '') &&
      (CHECKED_RULE_WORDS.has(words[next + 1]?.plain ?? '') || UNCHECKED_WORDS.has(words[next + 1]?.plain ?? ''))
        ? words[next]
        : void 0;
  if (notBefore !== void 0) next += 1;
  let said =
      columnNamedAt(table, words, next) !== null || valuesNamedAtWord(being, next).some(({ wordCount }) => wordCount > 1)
        ? NO_WORD_TOKEN
        : (words[next] ?? NO_WORD_TOKEN),
    endsHere =
      words[next + 1] === void 0 ||
      LIST_JOINERS.has(words[next + 1]?.plain ?? '') ||
      SORT_BY_PHRASES.some((phrase) => wordsMatchAt(words, next + 1, phrase)),
    isUnassigned = unassignedPhraseLengthAt(words, next) > 0 && !isColumnOrValueAt(being, next + 1),
    nextColumn = columnNamedAt(table, words, next + 1),
    isSetCheckbox =
      nextColumn !== null &&
      words[next + 1 + nextColumn.wordCount]?.plain === 'set' &&
      valueOrConditionAt(being, nextColumn.column, next + 1 + nextColumn.wordCount)?.wordCount === 1,
    isNoBeforeName = said.plain === 'no' && !hadEqualsWord && (rangeColumnAt(being, next + 1) !== null || isSetCheckbox || isUnassigned),
    isNoOfEither = said.plain === 'no' && !hadEqualsWord && !endsHere && !isNoBeforeName,
    isOfBoxes = CHECKED_RULE_WORDS.has(said.plain) || (UNCHECKED_WORDS.has(said.plain) && !isNoBeforeName);
  return {
    next,
    notBefore,
    said,
    isOfBoxes,
    isNoOfEither,
  };
}

export function isCheckboxRuleAlone(being: WordsBeingRead, at: number): boolean {
  let { next, isOfBoxes } = checkboxRuleAt(being, at);
  return isOfBoxes && !isColumnOrValueAt(being, next);
}

export function conditionWithoutColumnAt(being: WordsBeingRead, at: number): ConditionReadForColumn | null {
  let { typed, table, words, today } = being,
    { plain } = words[at] ?? NO_WORD_TOKEN;
  if (!/^[\d.<>≤≥$€£¥]/.test(plain) && !NUMBER_CONDITION_WORDS.has(plain) && !DATE_CONDITION_WORDS.has(plain)) return null;
  let saysOverdue = saysOverdueAt(words, at),
    readings: ConditionReadForColumn[] = [];
  for (let column of table.columns) {
    if (saysOverdue && !isDueColumn(column)) continue;
    let reading = readMeasureCondition(words, at, column, today);
    if (reading?.condition?.kind === 'isAmongTheLargest' || reading?.condition?.kind === 'isAmongTheSmallest') continue;
    if (reading === null || reading.wordCount < (readings[0]?.wordCount ?? 0)) continue;
    readings =
      reading.wordCount === readings[0]?.wordCount
        ? [
            ...readings,
            {
              ...reading,
              column,
            },
          ]
        : [
            {
              ...reading,
              column,
            },
          ];
  }
  let [only, ...others] = readings;
  if (only === void 0 || others.length > 0) return null;
  let slice = words.slice(at, at + only.wordCount),
    [lastWord, wordAfter] = [slice.at(-1) ?? NO_WORD_TOKEN, words[at + only.wordCount] ?? NO_WORD_TOKEN];
  if (
    slice.some(
      (word) =>
        valuesNamedAtWord(being, word.at).length > 0 ||
        table.columns.some((column) => isPeopleColumn(column) && leadingNameWordsOf(column).has(word.plain)) ||
        (word.plain.length > 2 &&
          columnNamesOf(table.columns).some(({ column, name }) => column !== only.column && name.includes(word.plain))),
    )
  )
    return null;
  if (only.column.kind === 'date') {
    if (lastWord === words.at(-1) && !/\s$/.test(typed) && /^\p{L}/u.test(lastWord.plain) && isEndOfColumnWords(being, lastWord.at)) return null;
    let saysMonthOrSlash = slice.some((word) => isMonthName(word.plain) || word.said === '/') && !slice.some((word) => /^\d{4}$/.test(word.plain)),
      isNearToday = today !== null && numbersOfCondition(only.condition).some((dayNumber) => Math.abs(dayNumber - dateToSerial(today)) <= DATE_NEAR_DAYS),
      isNearDates =
        only.column.areMoreValuesLeftOut ||
        (today !== null &&
          only.column.values.some(({ value }) => value?.kind === 'number' && Math.abs(value.value - dateToSerial(today)) <= 366));
    return (saysMonthOrSlash && !isNearToday) || plain === 'starting' || !isNearDates || table.columns.some(looksLikeDateColumn) ? null : only;
  }
  let letterWords = slice.filter((word) => /^\p{L}/u.test(word.plain) && !NUMBER_CONDITION_WORDS.has(word.plain)),
    named = columnNamedAt(table, words, letterWords[0]?.at ?? -1, 'evenIfUnsure'),
    namesOtherColumn = letterWords.length > 0 && (named?.column !== only.column || named.wordCount !== letterWords.length),
    isFollowedByNoun =
      [RECORD_NOUNS, TABLE_SUBJECT_NOUNS, TASK_NOUNS, FIRST_PERSON_WORDS].some((wordSet) => wordSet.has(wordAfter.plain)) ||
      isColumnOrValueAt(being, wordAfter.at),
    isOverdueNear = [wordAfter.at, at - 1, at - 2].some((nearAt) => saysOverdueAt(words, nearAt)),
    isOtherCurrency =
      letterWords.length === 0 &&
      only.column.kind !== 'currency' &&
      slice.some((word) => /^[$€£¥]$/.test(word.plain)) &&
      table.columns.some((column) => column !== only.column && measureOfColumn(column) === 'numbers');
  return namesOtherColumn || isFollowedByNoun || isOverdueNear || isOtherCurrency ? null : only;
}

export function checkboxColumnNamedAt({ table, words }: WordsBeingRead, at: number): CheckboxColumnNamed | null {
  for (let { column, name } of checkboxColumnNames(table.columns))
    for (let count = 1; count < name.length; count += 1) {
      let end = at + count;
      while (LINKING_VERBS.has(words[end]?.plain ?? '') || NOT_VERBS.has(words[end]?.plain ?? '')) end += 1;
      let [denied, ...moreDenied] = words.slice(at + count, end).filter(({ plain }) => NOT_VERBS.has(plain));
      if (end > at + count && moreDenied.length === 0 && nameMatchesAt(words, at, name.slice(0, count)) && wordsMatchAt(words, end, name.slice(count)))
        return {
          column,
          wordCount: end + name.length - count - at,
          denied,
        };
    }
  return null;
}

export function numberPartsOf(words: readonly TypedWord[], signsOfNumbers: SignsOfNumbers | undefined, isMonthFirst: boolean): NumberPartsRead {
  let isDecimalComma = signsOfNumbers?.decimalSign === 'comma',
    isGroupNotPoint = isDecimalComma && signsOfNumbers!.groupSign !== 'point',
    isGroupSpace = isDecimalComma && signsOfNumbers!.groupSign.endsWith('Space'),
    notPlaced: TypedWord[] = [],
    areSomeLeftAsTheyStand = !1,
    leaveAsTheyStand = (...doubted: TypedWord[]) => {
      ((areSomeLeftAsTheyStand = !0), notPlaced.push(...doubted));
    };
  for (let [at, word] of words.entries()) {
    let [wordBefore, wordAfter] = [words[at - 1] ?? NO_WORD_TOKEN, words[at + 1] ?? NO_WORD_TOKEN];
    if (isGroupNotPoint && /^-?(?!0)\d{1,3}(?:\.\d{3})+$/.test(word.said)) leaveAsTheyStand(word);
    let isDigitJustAfter = !wordAfter.isAfterBlank && /^\d/.test(wordAfter.said),
      isNumberJustBefore = !word.isAfterBlank && isNumberSaid(wordBefore);
    if (isDecimalComma && word.said === ',' && isDigitJustAfter && isNumberJustBefore && (isNumberSaid(wordAfter) || /[.,]/.test(wordBefore.said)))
      leaveAsTheyStand(wordBefore, word, wordAfter);
    else if (isDecimalComma && word.said === ',' && isDigitJustAfter && isNumberSaid(wordAfter)) notPlaced.push(word, wordAfter);
    let isShortNumberLast =
        !isGroupNotPoint &&
        wordAfter === words.at(-1) &&
        wordAfter.tail === '' &&
        /^\d{1,2}$/.test(wordAfter.said) &&
        /^-?[1-9]\d{0,2}(?:\.\d{3})*$/.test(word.said),
      isPointBetweenNumbers =
        isDecimalComma &&
        wordAfter.gap === '.' &&
        isNumberSaid(word) &&
        (isNumberSaid(wordAfter) || (/[.,]/.test(word.said) && /^\d/.test(wordAfter.said)));
    if (isPointBetweenNumbers && isShortNumberLast) notPlaced.push(wordAfter);
    else if (isPointBetweenNumbers) leaveAsTheyStand(word, wordAfter);
    if (isGroupSpace && /^\d{1,3}$/.test(word.said) && /^\s+$/.test(wordAfter.gap) && /^\d{3},\d+$/.test(wordAfter.said))
      leaveAsTheyStand(word, wordAfter);
    let isNumberAfter = !wordAfter.isAfterBlank && /^\d+$/.test(wordAfter.plain),
      isNumberBefore = !word.isAfterBlank && /^\d+$/.test(wordBefore.plain);
    if (!isMonthFirst && word.said === '/' && isNumberBefore && isNumberAfter) notPlaced.push(word);
  }
  return {
    notPlaced,
    areSomeLeftAsTheyStand,
    hasDecimalComma: isDecimalComma,
  };
}

export function emojiConditionsOf(
  { typed, table, given }: WordsBeingRead,
  asksByColumn: ReadonlyMap<ColumnId, AsksOfColumn>,
  sortBy: readonly SortKeyOfColumn[],
): string[] {
  let emojiSaid = [...new Set(given === null ? emojiInText(typed) : [])].filter(
      (emoji) => CROSS_MARK_EMOJI.has(emoji) || isColumnEmoji(table, emoji),
    ),
    textsOfAsks = (emojiSaid.length === 0 ? [] : table.columns).flatMap(({ c, name }) => {
      let { oneOf = [], noneOf = [], meets = [] } = asksByColumn.get(c) ?? {},
        isAsked = asksByColumn.has(c) || sortBy.some((key) => key.c === c);
      return oneOf
        .concat(noneOf)
        .map((value) => String(value?.value ?? ''))
        .concat(
          meets.map((condition) => ('text' in condition ? condition.text : '')),
          isAsked ? (name ?? '') : '',
        );
    });
  return emojiSaid.filter((emoji) => !textsOfAsks.some((text) => text.includes(emoji)));
}
export const LEAST_LETTERS_TO_COMPLETE_NAME = 3;
export const isWordBreakAt = (words: readonly TypedWord[], at: number, isFirst: boolean = false): boolean => {
  let word = words[at] ?? NO_WORD_TOKEN;
  let isSetApart = word.isInQuotes !== (words[at - 1]?.isInQuotes ?? false) || /^['’]\D/.test(word.said) || /[([…]|\.\.\./.test(word.gap);
  return isSymbolForNotOrIs(word) || (!isFirst && isSetApart);
};
export const breaksAllowedInNameCache = new WeakMap<string[], Set<number>>();
export const isUnbrokenAt = (words: readonly TypedWord[], at: number, name: string[]): boolean =>
  name.every(
    (nameWord, offset) =>
      !isWordBreakAt(words, at + offset, offset === 0) || breaksAllowedInNameCache.get(name)?.has(offset) === true,
  );
export const nameMatchesAt = (words: readonly TypedWord[], at: number, name: string[]): boolean =>
  wordsMatchAt(words, at, name.slice(0, -1)) &&
  isWordOrItsPlural(words[at + name.length - 1]?.plain ?? '', name.at(-1) ?? '') &&
  isUnbrokenAt(words, at, name);
export const columnNamesCache = new WeakMap<ColumnHolds[], ColumnNamed[]>();
export const COUNTS_FROM_RANK: Record<ColumnNameCounting, number> = {
  sureOnes: 0,
  evenAWord: 1,
  evenIfUnsure: 2,
  never: 3,
};
export const ESTIMATE_WORDS = wordSetWith('est estimated approx');
export const NEGATING_PREFIXES = wordSetWith('non un ex never dont');
export const isNameAlike = (nameWords: string[], word: string): boolean =>
  nameWords.some((nameWord) => nameWord === word || isAbbreviationOf(nameWord, word) || isAbbreviationOf(word, nameWord));
export const MOST_NAME_WORDS = 8;
export const columnNamePartsCache = new WeakMap<ColumnHolds[], ColumnNamed[]>();
export const isTellingNameWord = (word: string): boolean =>
  /^\p{L}{2}/u.test(word) && word !== 'date' && !NON_NAME_WORD_SETS.some((wordSet) => wordSet.has(word));
export const columnNamesByStartCache = new WeakMap<ColumnHolds[], Map<string, ColumnNamed[]>>();
export const hasZeroValues = cachedPerObject(
  (column: ColumnHolds) =>
    measureOfColumn(column) === 'numbers' && column.values.some(({ value }) => value?.value === 0),
);
export const BLANK_LIKE_TEXT_PATTERN = /^(?:[-–—]+|n\/a|none)$/i;
export const blankValuesOfColumn = cachedPerObject((column: ColumnHolds): (ValueContents | null)[] => {
  let texts = column.values.flatMap(({ value }) => (value?.kind === 'text' ? [value] : []));
  if (texts.some(({ value }) => /^\++$/.test(value.trim()))) return [null];
  return [null, ...texts.filter(({ value }) => BLANK_LIKE_TEXT_PATTERN.test(value.trim()))];
});
export const dateLikeTextPattern =
  /^\d{1,4}([-/.])\d{1,2}\1\d{1,4}(?:[ T]\d{1,2}:\d{2}.*)?$|^\d{1,2}\/\d{1,2}$|^(?=.*\d)(?:\d{1,2} )?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? ?\d{0,2}(?:,? ?\d{4})?$/i;
export const looksLikeDateColumn = cachedPerObject(
  (column: ColumnHolds) =>
    measureOfColumn(column) === null &&
    column.kind !== 'checkbox' &&
    (columnNameWords(column).some((word) => /^(?:dates?|day|due|deadline|eta)$/.test(word)) ||
      column.values
        .slice(0, 50)
        .some(({ value }) => value?.kind === 'text' && dateLikeTextPattern.test(value.value.slice(0, 20)))),
);
export const CROSS_MARK_EMOJI = wordSetWith('❌ ❎ \uD83D\uDEAB ⛔ \uD83D\uDED1 ✖ ➖ \uD83D\uDC4E \uD83D\uDE45');
export const emojiInText = (text: string): string[] => text.match(/\p{Extended_Pictographic}/gu) ?? [];
export const emojiInColumn = cachedPerObject(
  ({ values, optionsOfDropdown }: ColumnHolds) =>
    new Set<string>(
      [...values.map(({ value }) => String(value?.value ?? '')), ...(optionsOfDropdown ?? [])].flatMap(emojiInText),
    ),
);
export const singleWordValuesOf = cachedPerObject(
  ({ values }: ColumnHolds) =>
    new Set<string>(
      values.flatMap(({ value }) => {
        if (value?.kind !== 'text' || value.value.trim().split(/\s+/, 3).length > 2) return [];
        let [onlyWord, ...moreWords] = plainWordsOf(value.value);
        return onlyWord === undefined || moreWords.length > 0 ? [] : [onlyWord];
      }),
    ),
);
export const unassignedPhraseLengthAt = (words: readonly TypedWord[], at: number): number => {
  let length = UNASSIGNED_PHRASES.find((phrase) => wordsMatchAt(words, at, phrase))?.length ?? 0;
  return words[at + length - 1]?.plain === 'assigned' && words[at + length]?.plain === 'to' ? 0 : length;
};
export const isOnlyTextColumn = ({ columns: [onlyColumn] }: Pick<TableHolds, 'columns'>, column: ColumnHolds): boolean =>
  column === onlyColumn && column.kind === 'text' && !isPeopleColumn(column);
export const MOST_LISTED_VALUES = 12;
export const isColumnOfFewValues = (column: ColumnHolds): boolean =>
  column.optionsOfDropdown !== null ||
  column.kind === 'fewWords' ||
  isPeopleColumn(column) ||
  (column.kind === 'text' &&
    !column.areMoreValuesLeftOut &&
    column.values.length <= MOST_LISTED_VALUES &&
    column.values.some(({ value, records }) => value !== null && records > 1));

export const isDueColumn = (column: ColumnHolds): boolean => columnNameWords(column).some((word) => DUE_WORDS.has(word));

export const isRankColumn = (column: ColumnHolds): boolean => columnNameWords(column).some((word) => RANK_WORDS.has(word));
export const NUMBER_SIGN_OR_HYPHEN_PATTERN = /(?<=\d)[-+−]+(?!\S)|(?<=[\p{L}\p{N}])-(?=[\p{L}\p{N}])/gu;
export const PLAINLY_TYPED_PATTERN = /^(?!.*(?:\.\.|\b(?:plus|minus)\b))[\p{L}\p{N}\s,/&'’"“”()?!.]*$/isu;
export const valueLabelsCache = new WeakMap<ColumnHolds, ValueLabel[]>();
export const COMMAND_WORD_SETS = [
  COMMAND_WORDS,
  TASK_NOUNS,
  BLANK_WORDS,
  FILLED_WORDS,
  QUESTION_FILLER_WORDS,
  DATE_CONDITION_WORDS,
  NUMBER_CONDITION_WORDS,
  TEXT_TEST_WORDS,
  LARGEST_SMALLEST_WORDS,
];
export const NON_NAME_WORD_SETS = [
  ...COMMAND_WORD_SETS.filter((wordSet) => wordSet !== QUESTION_FILLER_WORDS),
  CHECKED_RULE_WORDS,
  UNCHECKED_WORDS,
  WORDS_NOT_TAKEN_AS_VALUES,
  new Set<string>(UNASSIGNED_PHRASES.flat()),
];
export const pluralFormsOf = (word: string): string[] =>
  [word, `${word}s`, `${word}es`].concat(word.endsWith('y') ? `${word.slice(0, -1)}ies` : []);
export const leadingNameWordsOf = cachedPerObject(
  (column: ColumnHolds) =>
    new Set<string>(
      [plainWordsOf(column.name ?? ''), ...valueLabelsOf(column).map((label) => label.words)].flatMap(
        (words) => words.slice(0, -1),
      ),
    ),
);
export const valuesNamedCache = new WeakMap<TableHolds, WeakMap<readonly TypedWord[], Map<string, ValueNamed[]>>>();

export const DATE_NEAR_DAYS = 92;
export const checkboxColumnNames = cachedPerObject((columns: ColumnHolds[]): ColumnNamed[] =>
  columnNamesOf(columns).filter(({ column, name }) => column.kind === 'checkbox' && name.length > 1),
);
export const valuesNamedAtWord = ({ table, words }: Pick<WordsBeingRead, 'table' | 'words'>, at: number): ValueNamed[] =>
  valuesNamedAt(table, words, at, {
    only: null,
    rather: null,
  });
export const isColumnOrValueAt = (being: Pick<WordsBeingRead, 'table' | 'words'>, at: number): boolean =>
  columnNamedAt(being.table, being.words, at, 'evenAWord') !== null || valuesNamedAtWord(being, at).length > 0;
export const isNumberSaid = ({ said }: TypedWord): boolean => /^-?[\d.,]*\d$/.test(said);
export const isColumnEmoji = ({ columns }: Pick<TableHolds, 'columns'>, emoji: string): boolean =>
  columns.some((column) => isColumnOfFewValues(column) && emojiInColumn(column).has(emoji));
