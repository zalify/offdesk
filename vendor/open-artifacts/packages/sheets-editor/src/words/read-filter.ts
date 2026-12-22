import type { CellCondition, ColumnId, SortDirection, ValueContents } from '@openartifactsai/sheets-core';
import type { ColumnHolds, TableHolds, WordsReadAsFilter } from '../state/initial-state.ts';
import type { SortKeyOfColumn } from '../state/event-reducer.ts';
import type { SignsOfNumbers } from '../model/workbook.ts';
import type { FilterLine } from '../tables/filter-model.ts';
import type { PhraseMeaning, TypedWord } from './tokens.ts';
import type { ConditionRead } from './conditions.ts';
import type { ColumnNamed, NumberPartsRead, WordsBeingRead } from './column-names.ts';
import { filterEntry, filterOfEntries } from '../tables/filter-model.ts';
import { NO_WORD_TOKEN, wordsMatchAt, splitIntoWords, isWordOrItsPlural, plainWordsOf } from './tokens.ts';
import { ON_TOP_PHRASES, SUPERLATIVE_DIRECTIONS, SORT_KEY_JOINERS, TEXT_TEST_WORDS, NUMBER_CONDITION_WORDS, DATE_CONDITION_WORDS, MOST_CHARACTERS_OF_WORDS, HIDING_WORDS, SORT_BY_PHRASES, EQUALS_WORDS, LIST_JOINERS, NEGATING_WORDS, FIRST_PERSON_WORDS, LARGEST_SMALLEST_WORDS, COMMAND_WORDS, BLANK_WORDS, FILLED_WORDS, TASK_NOUNS, ALL_WORDS, EMPTY_WORDS, FILTER_FILLER_WORDS, CHECKED_RULE_WORDS, NON_COLUMN_SUPERLATIVES, AGE_SUPERLATIVES, DATE_SUPERLATIVES, NO_WITHOUT_WORDS, SORT_VERBS, SHOW_VERBS, ANYONE_WORDS, IS_HAS_WORDS, POSSESSIVE_ONES_WORDS, EXCLUDE_VERBS, HAVING_WORDS, QUESTION_FILLER_WORDS, YET_WORD, WORDS_NOT_TAKEN_AS_VALUES, SORT_DIRECTION_PHRASES, RANGE_DIRECTION_PHRASES, NONE_OR_ANY_WORDS } from './vocabulary.ts';
import { columnNamedAt, PLAINLY_TYPED_PATTERN, NUMBER_SIGN_OR_HYPHEN_PATTERN, valueNamedAt, valuesNamedAt, unassignedPhraseLengthAt, hasZeroValues, isOnlyTextColumn, looksLikeDateColumn, leadingNameWordsOf, isWordBreakAt, isSingleWordValueOf, blankValuesOfColumn, numberPartsOf, valueOrConditionAt, isMeasureLongerAt, valuesNamedAtWord, checkboxColumnNamedAt, isColumnOrValueAt, isUnassignedValueAt, sortedColumnAt, conditionOfColumnAt, isCheckboxRuleAlone, numberConditionColumnAt, conditionWithoutColumnAt, checkboxRuleAt, isSortPhraseAt, rangeColumnAt, emojiConditionsOf, isEndOfColumnWords, isColumnEmoji } from './column-names.ts';
import { measureOfColumn, isPeopleColumn, valuesOfUserInColumn } from './column-holds.ts';
import { isRankColumn, isDueColumn } from './column-names.ts';
import {
  testPhraseWordCountAt,
  columnComparisonAt,
  startsNumberComparisonAt,
  readTextCondition,
  readCellTestCondition,
  readMeasureCondition,
  readEqualsNumberCondition,
} from './conditions.ts';
import { saysOverdueAt } from './dates.ts';
import { dateToSerial } from '../model/date-serials.ts';
import { columnNameWords } from './numbers.ts';
/** What the words ask of a column: values to show, values to hide, conditions to meet. */
export interface AsksOfColumn {
  oneOf: (ValueContents | null)[];
  noneOf: (ValueContents | null)[];
  meets: CellCondition[];
}
/** The sort keys read from the words, the column of the last one, and where the words go on. */
export interface SortKeysRead {
  keys: SortKeyOfColumn[];
  last: ColumnHolds | null;
  next: number;
}
/** How to read words as a filter. */
export interface FilterWordsSituation {
  /** Read the words as asking of this column only. */
  only?: ColumnId;
  /** Today's date, `YYYY-MM-DD`; without it no dates are read. */
  today?: string | null;
  /** Read values only after the name of their column. */
  needsHeaders?: boolean;
  signsOfNumbers?: SignsOfNumbers;
  isMonthFirst?: boolean;
}
/** What the words ask of a column at a place, and how many words it takes. */
export type TestRead =
  | ({ kind: 'condition' } & ConditionRead)
  | { kind: 'values'; values: (ValueContents | null)[]; wordCount: number; isNot?: true }
  | { kind: 'viewer'; wordCount: number };
/** A condition read for a column. */
export interface ConditionReadForColumn extends ConditionRead {
  column: ColumnHolds;
}
/** A word that applies to a column: `of` is the column, or `null` until one is named. */
interface WordForColumn {
  word: TypedWord;
  of: ColumnHolds | null;
}
/** A joining word, and the column named before it. */
interface JoinerAfterColumn {
  word: TypedWord;
  after: ColumnHolds | null;
}
export interface FilterWordsLeftOver {
  withNoPlace: ReadonlySet<TypedWord>;
  emojiWithNoPlace: string[];
  isAtOdds: boolean;
  headersAlone: ReadonlySet<TypedWord>;
  awaitHeader: ReadonlySet<TypedWord>;
  awaitsCondition: ColumnHolds | null;
  endOfNotSure: TypedWord;
  digits: NumberPartsRead;
}
export function filterClausesOfAsks(asksByColumn: Map<ColumnId, AsksOfColumn>): FilterLine[] {
  const clauses: FilterLine[] = [];
  for (const [
    c,
    {
      oneOf,
      noneOf,
      meets: [condition],
    },
  ] of asksByColumn) {
    const [kind, [firstValue, ...otherValues]]: ['isOneOf' | 'isNoneOf', (ValueContents | null)[]] =
      oneOf.length > 0 ? ['isOneOf', oneOf] : ['isNoneOf', noneOf];
    if (condition !== undefined)
      clauses.push(
        filterEntry(c, {
          kind: 'meets',
          condition,
        }),
      );
    else if (firstValue !== undefined)
      clauses.push(
        filterEntry(c, {
          kind,
          values: [firstValue, ...otherValues],
        }),
      );
  }
  return clauses;
}
export function readSortKeys(
  holds: TableHolds,
  words: readonly TypedWord[],
  from: number,
  notPlace: (word: TypedWord) => void,
  isDirectionOnly: boolean = false,
): SortKeysRead {
  const keys: SortKeyOfColumn[] = [];
  let lastColumn: ColumnHolds | null = null;
  let joiner: TypedWord | null = isDirectionOnly ? NO_WORD_TOKEN : (words[from - 1] ?? null);
  let at = from;
  while (at < words.length) {
    const word = words[at] ?? NO_WORD_TOKEN;
    const lastKey = joiner === null || joiner.plain === ',' ? keys.at(-1) : undefined;
    const direction = sortDirectionAt(words, at, lastColumn);
    const onTopPhrase = ON_TOP_PHRASES.find((phrase) => wordsMatchAt(words, at + 1, phrase));
    const superlativeDirection = onTopPhrase === undefined ? undefined : SUPERLATIVE_DIRECTIONS.get(word.plain);
    const named: ColumnNamed | null = joiner === null ? null : columnNamedAt(holds, words, at, 'evenIfUnsure');
    if (lastKey !== undefined && direction !== undefined) {
      keys[keys.length - 1] = {
        ...lastKey,
        direction: direction[1],
      };
      joiner = null;
      at += direction[0].length;
    } else if (lastKey !== undefined && superlativeDirection !== undefined && lastColumn !== null && isSuperlativeFor(lastColumn, word.plain)) {
      keys[keys.length - 1] = {
        ...lastKey,
        direction: superlativeDirection,
      };
      joiner = null;
      at += 1 + (onTopPhrase?.length ?? 0);
    } else if (named !== null && keys.every(({ c }) => c !== named.column.c)) {
      keys.push({
        c: named.column.c,
        direction: 'ascending',
      });
      [lastColumn, joiner] = [named.column, null];
      at += named.wordCount;
    } else {
      let isColumnWord = word.plain === 'column' || (word.plain === 'date' && lastColumn?.kind === 'date');
      if (joiner === null && SORT_KEY_JOINERS.has(word.plain)) joiner = word;
      else if (!(joiner === null ? isColumnWord : SORT_LIST_WORDS.has(word.plain))) break;
      at += 1;
    }
  }
  const endsWithAnd = keys.length > 0 && at < words.length && joiner?.plain === 'and';
  if (joiner !== null && joiner.plain !== ',' && !endsWithAnd) notPlace(joiner);
  return {
    keys,
    last: lastColumn,
    next: at,
  };
}
export function knownWordsForColumn(column: ColumnHolds | null, today: string | null): Set<string> | null {
  if (column === null || column.kind === 'checkbox') return null;
  let measure = measureOfColumn(column);
  if (measure === null) return TEXT_TEST_WORDS;
  if (measure === 'numbers') return NUMBER_CONDITION_WORDS;
  return today === null ? null : DATE_CONDITION_WORDS;
}
export function readWordsAsFilter(
  typed: string,
  holds: TableHolds,
  viewerId: string | null,
  { only: onlyC, today = null, needsHeaders = !1, signsOfNumbers, isMonthFirst = !0 }: FilterWordsSituation = {},
): WordsReadAsFilter {
  if (typed.length > MOST_CHARACTERS_OF_WORDS) return FILTER_WORDS_NOT_READ;
  let isTypedPlainly = PLAINLY_TYPED_PATTERN.test(typed.replace(NUMBER_SIGN_OR_HYPHEN_PATTERN, '')),
    onlyColumn = onlyC === void 0 ? null : (holds.columns.find(({ c }) => c === onlyC) ?? null);
  if (onlyC !== void 0 && onlyColumn === null) return FILTER_WORDS_NOT_READ;
  let words = splitIntoWords(typed, onlyColumn === null, signsOfNumbers),
    being: WordsBeingRead = {
      typed,
      table: holds,
      words,
      today,
      given: onlyColumn,
    },
    numberParts = numberPartsOf(words, signsOfNumbers, isMonthFirst),
    wordsNotPlacedSet = new Set(numberParts.notPlaced),
    notPlaced = {
      push: (...unplacedWords: TypedWord[]) => unplacedWords.forEach((unplaced) => wordsNotPlacedSet.add(unplaced)),
    },
    asksByColumn = new Map<ColumnId, AsksOfColumn>(),
    sortBy: SortKeyOfColumn[] = [],
    pendingSortVerb: TypedWord | null = null,
    asksForAll = !1,
    negation = null as WordForColumn | null,
    havingWord: TypedWord | null = null,
    pendingJoiner: JoinerAfterColumn | null = null,
    hidingWord: WordForColumn | null = null,
    wasColumnTouched = !1,
    noteColumnTouched = (column: ColumnHolds) => {
      if (((wasColumnTouched = !0), hidingWord !== null && hidingWord.of !== null && hidingWord.of !== column))
        notPlaced.push(hidingWord!.word);
      if (hidingWord !== null)
        hidingWord = {
          ...hidingWord,
          of: column,
        };
    },
    yetWord: TypedWord | null = null,
    lastColumn = null as ColumnHolds | null,
    currentColumn = null as ColumnHolds | null,
    columnOfLastTest: ColumnHolds | null = null,
    addValuesFor = (column: ColumnHolds, values: (ValueContents | null)[], asNoneOf?: boolean) => {
      if ((noteColumnTouched(column), column !== columnOfLastTest)) columnOfLastTest = null;
      if (pendingJoiner !== null && pendingJoiner.after !== null && pendingJoiner.after !== column)
        notPlaced.push(pendingJoiner.word);
      if (negation !== null && negation.of !== null && negation.of !== column) negation = null;
      let asks = asksByColumn.get(column.c) ?? {
        oneOf: [],
        noneOf: [],
        meets: [],
      };
      asksByColumn.set(column.c, asks);
      let list = (asNoneOf ?? negation !== null) ? asks.noneOf : asks.oneOf,
        keys = new Set(list.map(filterValueKey));
      for (let value of values) {
        if (!keys.has(filterValueKey(value))) list.push(value);
        keys.add(filterValueKey(value));
      }
      if (negation !== null)
        negation = {
          ...negation,
          of: column,
        };
      [havingWord, pendingJoiner, lastColumn, currentColumn] = [null, null, column, column];
    },
    resetCurrentColumn = () => {
      if ((([currentColumn, columnOfLastTest] = [null, null]), negation !== null && negation.of !== null))
        negation = null;
    },
    noteNegation = (word: TypedWord) => {
      if (negation !== null && negation.of === null) notPlaced.push(negation.word);
      if (
        ((negation = {
          word: word,
          of: null,
        }),
        (currentColumn = null),
        hidingWord !== null && word.plain === 'except')
      )
        notPlaced.push(word);
      if (HIDING_WORDS.has(word.plain))
        hidingWord ??= {
          word: word,
          of: null,
        };
    },
    isNegated = (column: ColumnHolds) => negation !== null && negation.of === column,
    noteJoiner = (word: TypedWord) => {
      if (negation !== null && negation.of === null) notPlaced.push(negation.word);
      if (word.said === '/' && /\/\s*\d/.test(lastColumn?.name ?? '')) notPlaced.push(word);
      if (word.plain === 'or')
        pendingJoiner = {
          word: word,
          after: lastColumn,
        };
      if (word.plain === 'or' && lastColumn === null) notPlaced.push(word);
    },
    addCondition = (column: ColumnHolds, condition: CellCondition) => {
      if ((noteColumnTouched(column), pendingJoiner !== null)) notPlaced.push(pendingJoiner.word);
      let negationWord = negation !== null && negation.of === null ? negation.word : null,
        negatedCondition: CellCondition | null =
          condition.kind === 'numberIs' && condition.comparison === 'equalTo'
            ? {
                ...condition,
                comparison: 'notEqualTo',
              }
            : condition.kind === 'textContains'
              ? {
                  ...condition,
                  kind: 'textDoesNotContain',
                }
              : condition.kind === 'textIs'
                ? {
                    ...condition,
                    kind: 'textIsNot',
                  }
                : null;
      if (negationWord !== null && negatedCondition === null) notPlaced.push(negationWord);
      let asks = asksByColumn.get(column.c) ?? {
        oneOf: [],
        noneOf: [],
        meets: [],
      };
      (asksByColumn.set(column.c, asks),
        asks.meets.push(negationWord !== null && negatedCondition !== null ? negatedCondition : condition),
        ([negation, havingWord, pendingJoiner, lastColumn, currentColumn] = [null, null, null, column, null]));
    },
    endClause = () => {
      if (negation !== null && negation.of === null) notPlaced.push(negation.word);
      if (havingWord !== null) notPlaced.push(havingWord);
      if (pendingJoiner !== null) notPlaced.push(pendingJoiner.word);
      [negation, havingWord, pendingJoiner, lastColumn, currentColumn, columnOfLastTest] = [
        null,
        null,
        null,
        null,
        null,
        null,
      ];
    },
    addSortKeys = (keys: SortKeyOfColumn[], from: number, to: number) => {
      if ((endClause(), sortBy.length > 0)) notPlaced.push(...words.slice(from, to));
      sortBy = [...sortBy, ...keys];
    },
    unreadConditionWord = NO_WORD_TOKEN,
    placeTest = (column: ColumnHolds, test: TestRead, at: number) => {
      let values =
          test.kind === 'viewer' ? valuesOfUserInColumn(column, viewerId) : test.kind === 'values' ? test.values : [],
        includesBlank =
          test.kind === 'values' &&
          test.isNot !== !0 &&
          values.includes(null) &&
          !EMPTY_WORDS.has(words[at]?.plain ?? '');
      if (onlyColumn === null && includesBlank && hasZeroValues(column)) notPlaced.push(...words.slice(at, at + 1));
      if (test.kind === 'condition' && test.condition !== null) addCondition(column, test.condition);
      else if (test.kind === 'condition')
        ((unreadConditionWord = words[at + test.wordCount - 1] ?? NO_WORD_TOKEN), notPlaced.push(unreadConditionWord));
      else if (values.length === 0) notPlaced.push(...words.slice(at + test.wordCount - 1, at + test.wordCount));
      else if (test.kind === 'values' && test.isNot === !0) {
        if (negation !== null && negation.of === column) notPlaced.push(...words.slice(at, at + 1));
        let isNegatedHere = negation !== null && negation.of === null;
        ((negation = null), addValuesFor(column, values, !isNegatedHere));
      } else addValuesFor(column, values);
      return at + test.wordCount;
    },
    wordsNamingColumns = new Set<TypedWord>(),
    partialValueWords = new Set<TypedWord>(),
    columnForKnownWords = onlyColumn,
    stopsReading = !1,
    notPlace = (word: TypedWord) => {
      if ((notPlaced.push(word), NUMBER_CONDITION_WORDS.has(word.plain) || DATE_CONDITION_WORDS.has(word.plain)))
        stopsReading = !0;
    },
    readForColumn = (column: ColumnHolds, at: number) => {
      let word = words[at] ?? NO_WORD_TOKEN,
        test = valueOrConditionAt(being, column, at),
        named = columnNamedAt(holds, words, at);
      if (named !== null && (test === null || test.wordCount < named.wordCount)) {
        let afterName = at + named.wordCount;
        if (named.column !== column || isMeasureLongerAt(being, column, afterName - 1, valueOrConditionAt(being, column, afterName)))
          notPlaced.push(...words.slice(at, afterName));
        return afterName;
      }
      if (word.isAfterHyphen) notPlaced.push(word);
      if (test !== null) return placeTest(column, test, at);
      if (NEGATING_WORDS.has(word.plain)) noteNegation(word);
      else if (LIST_JOINERS.has(word.plain)) noteJoiner(word);
      else {
        if (ALL_WORDS.has(word.plain)) asksForAll = !0;
        else if (!FILTER_FILLER_WORDS.has(word.plain) || isRangeWordFor(word, column)) notPlace(word);
        resetCurrentColumn();
      }
      return at + 1;
    },
    readSortAt = (at: number, isDirectionOnly: boolean = !1) => {
      let {
        keys,
        last: lastSortColumn,
        next,
      } = readSortKeys(holds, words, at, (word) => notPlaced.push(word), isDirectionOnly);
      if (isDirectionOnly && next === at) notPlaced.push(...words.slice(at, at + 1));
      addSortKeys(keys, at, next);
      let wordAfter = words[next];
      if (
        wordAfter !== void 0 &&
        lastSortColumn !== null &&
        !LIST_JOINERS.has(words[next - 1]?.plain ?? '') &&
        (valueOrConditionAt(being, lastSortColumn, next) !== null || isFillerWord(wordAfter))
      )
        notPlaced.push(wordAfter);
      return isDirectionOnly ? Math.max(next, at + 1) : next;
    },
    readSuperlativeAt = (at: number) => {
      let { plain } = words[at] ?? NO_WORD_TOKEN,
        direction = SUPERLATIVE_DIRECTIONS.get(plain);
      if (direction === void 0) return null;
      let named = columnNamedAt(holds, words, at + 1, 'evenIfUnsure'),
        saysDate = named?.column.kind === 'date' && words[at + 1 + named.wordCount]?.plain === 'date',
        wordCount = 1 + (named?.wordCount ?? 0) + Number(saysDate),
        onTopPhrase = ON_TOP_PHRASES.find((phrase) => wordsMatchAt(words, at + wordCount, phrase)),
        [column, ...otherColumns] = holds.columns.filter((candidate) => isSuperlativeFor(candidate, plain)),
        isTested = (asksByColumn.get(column?.c ?? '')?.meets.length ?? 0) > 0,
        fitsAlone =
          otherColumns.length === 0 &&
          !NON_COLUMN_SUPERLATIVES.has(plain) &&
          (isTested || !AGE_SUPERLATIVES.has(plain)) &&
          !holds.columns.some(isRankColumn) &&
          !(DATE_SUPERLATIVES.has(plain) && holds.columns.some(looksLikeDateColumn)),
        sortColumn = named === null ? (fitsAlone ? column : void 0) : named.column,
        isAlsoNamedValue = named !== null && valuesNamedAtWord(being, at + 1).length > 0;
      if (onTopPhrase === void 0 || sortColumn === void 0 || !isSuperlativeFor(sortColumn, plain) || isAlsoNamedValue)
        return null;
      return {
        key: {
          c: sortColumn.c,
          direction,
        },
        wordCount: wordCount + onTopPhrase.length,
      };
    },
    atAfterColumn = -1;
  for (let at = 0; at < words.length; ) {
    if (wasColumnTouched) [wasColumnTouched, atAfterColumn] = [!1, at];
    if (stopsReading) {
      notPlaced.push(...words.slice(at));
      break;
    }
    if (onlyColumn !== null) {
      at = readForColumn(onlyColumn, at);
      continue;
    }
    let word = words[at] ?? NO_WORD_TOKEN;
    if (word.isAfterHyphen) notPlaced.push(word);
    let checkboxPhrase = checkboxColumnNamedAt(being, at);
    if (checkboxPhrase !== null) {
      if (checkboxPhrase.denied !== void 0) noteNegation(checkboxPhrase.denied);
      (addValuesFor(checkboxPhrase.column, [CHECKED_BOOLEAN_VALUE]),
        resetCurrentColumn(),
        (at += checkboxPhrase.wordCount));
      continue;
    }
    let valueNamed = valueNamedAt(holds, words, at, {
      only: null,
      rather: currentColumn,
    });
    if (/[–—]/.test(word.gap) && currentColumn !== null && valueNamed?.column === currentColumn) notPlaced.push(word);
    let valueNamedHere =
        valueNamed?.wordCount === 1 &&
        NEGATING_WORDS.has(word.plain) &&
        (isColumnOrValueAt(being, at + 1) || isUnassignedValueAt(being, at + 1))
          ? null
          : valueNamed,
      columnNamed = columnNamedAt(holds, words, at) ?? sortedColumnAt(being, at),
      valueNamedSure = valueNamedHere?.isFirstName === !0 && columnNamed !== null ? null : valueNamedHere,
      [testAt, negatingWord]: [number, TypedWord | null] = [at + (columnNamed?.wordCount ?? 0), null];
    if (columnNamed?.column.kind === 'date' && words[testAt]?.plain === 'date') testAt += 1;
    let afterColumn = testAt;
    while (EQUALS_WORDS.has(words[testAt]?.plain ?? '')) testAt += 1;
    let testForColumnAt = (wordAt: number): TestRead | null => {
      if (columnNamed === null) return null;
      if (!isOnlyTextColumn(holds, columnNamed.column)) return valueOrConditionAt(being, columnNamed.column, wordAt);
      let textTest = conditionOfColumnAt(being, columnNamed.column, wordAt);
      return textTest === null
        ? null
        : {
            kind: 'condition',
            ...textTest,
          };
    };
    if (
      columnNamed !== null &&
      words[testAt]?.plain === 'in' &&
      testForColumnAt(testAt) === null &&
      valueNamedAt(holds, words, testAt + 1, {
        only: columnNamed.column,
        rather: null,
      }) !== null
    )
      testAt += 1;
    if (
      testForColumnAt(testAt) === null &&
      NEGATING_WORDS.has(words[testAt]?.plain ?? '') &&
      testForColumnAt(testAt + 1) !== null
    )
      ((negatingWord = words[testAt] ?? null), (testAt += 1));
    let testRead = testForColumnAt(testAt),
      test =
        columnNamed?.isPart === !0 && saysOverdueAt(words, testAt) && !isDueColumn(columnNamed.column)
          ? null
          : testRead,
      isCheckboxNameEnd =
        columnNamed?.column.kind === 'checkbox' &&
        isWordOrItsPlural(
          words[afterColumn - 1]?.plain ?? '',
          plainWordsOf(columnNamed.column.name ?? '').at(-1) ?? '',
        ),
      hasTest = test !== null || (isCheckboxNameEnd && isCheckboxRuleAlone(being, afterColumn)),
      isValueAsLongAsColumn =
        valueNamedSure !== null && columnNamed !== null && valueNamedSure.wordCount === columnNamed.wordCount,
      isValueNameLonger =
        valueNamedHere === null &&
        columnNamed !== null &&
        (valuesNamedAt(holds, words, at, {
          only: null,
          rather: currentColumn,
        })[0]?.wordCount ?? 0) >= columnNamed.wordCount,
      prefersColumn =
        columnNamed !== null &&
        (isValueNameLonger
          ? hasTest
          : valueNamedSure === null ||
            valueNamedSure.wordCount < columnNamed.wordCount ||
            (isValueAsLongAsColumn && (valueNamedSure.column === columnNamed.column || hasTest))),
      sortByPhrase = SORT_BY_PHRASES.find((phrase) => wordsMatchAt(words, at, phrase)),
      largestBy = LARGEST_SMALLEST_WORDS.has(word.plain) ? numberConditionColumnAt(being, at) : null,
      namesNothing = columnNamed === null && valueNamedSure === null,
      superlative = namesNothing ? readSuperlativeAt(at) : null,
      bareCondition = namesNothing && !needsHeaders ? conditionWithoutColumnAt(being, at) : null,
      sortDirectionAfter =
        lastColumn !== null &&
        measureOfColumn(lastColumn) !== null &&
        (asksByColumn.get(lastColumn.c)?.meets.length ?? 0) > 0 &&
        word.plain.length > 1
          ? sortDirectionAt(words, at, lastColumn)
          : void 0;
    if (columnNamed !== null && prefersColumn) {
      let { column } = columnNamed;
      if (test !== null && isMeasureLongerAt(being, column, at + columnNamed.wordCount - 1, test)) {
        (notPlaced.push(...words.slice(at, testAt + test.wordCount)), (at = testAt + test.wordCount));
        continue;
      }
      let noOrWithoutWord =
        negation !== null && negation.of === null && NO_WITHOUT_WORDS.has(negation.word.plain) ? negation.word : null;
      if (
        test !== null &&
        noOrWithoutWord !== null &&
        isPeopleColumn(column) &&
        testAt === afterColumn &&
        (test.kind === 'viewer' || (test.kind === 'values' && test.isNot !== !0))
      ) {
        (notPlaced.push(...words.slice(noOrWithoutWord.at, testAt + test.wordCount)),
          (negation = null),
          (at = testAt + test.wordCount));
        continue;
      }
      if (test !== null) {
        if (wordsMatchAt(words, testAt, ['set', 'to'])) resetCurrentColumn();
        if (negatingWord !== null) noteNegation(negatingWord);
        ((at = placeTest(column, test, testAt)), (columnOfLastTest = currentColumn));
        continue;
      }
      let saysSuperlativeFirst =
        measureOfColumn(column) !== null &&
        words[afterColumn + 1]?.plain === 'first' &&
        SUPERLATIVE_DIRECTIONS.has(words[afterColumn]?.plain ?? '');
      if (
        negation === null &&
        havingWord === null &&
        (saysSuperlativeFirst || sortDirectionAt(words, afterColumn, column) !== void 0)
      ) {
        at = readSortAt(at, !0);
        continue;
      }
      at = afterColumn;
      let negationWord = negation !== null && negation.of === null ? negation.word : null,
        saysNoOrWithout = negationWord !== null && NO_WITHOUT_WORDS.has(negationWord.plain),
        isSameColumn = currentColumn === column && !LIST_JOINERS.has(words[word.at - 1]?.plain ?? '');
      if (column.kind === 'checkbox') {
        let { next: boxWordAt, notBefore, said: boxWord, isOfBoxes, isNoOfEither } = checkboxRuleAt(being, afterColumn);
        if ((columnNamed.isPart && !isOfBoxes) || (words[word.at - 1]?.plain === 'to' && !isCheckboxNameEnd))
          notPlaced.push(...words.slice(word.at, afterColumn));
        if (isNoOfEither) {
          let [valueAfter] = valuesNamedAtWord(being, boxWordAt + 1);
          notPlaced.push(...words.slice(boxWordAt, boxWordAt + 1 + (valueAfter?.wordCount ?? 1)));
        }
        if (isOfBoxes) {
          at = boxWordAt + 1;
          let negatingWords = [negationWord, notBefore, CHECKED_RULE_WORDS.has(boxWord.plain) ? void 0 : boxWord].filter(
            (negating): negating is TypedWord => negating !== null && negating !== void 0,
          );
          if (negatingWords.length > 1) notPlaced.push(boxWord);
          else if (negationWord === null && negatingWords[0] !== void 0) noteNegation(negatingWords[0]);
        }
        addValuesFor(column, [CHECKED_BOOLEAN_VALUE]);
      } else if (isOnlyTextColumn(holds, column)) {
        if (negationWord !== null && saysNoOrWithout) notPlaced.push(negationWord);
        let nextWord = words.slice(testAt).find(({ plain }) => !NEGATING_WORDS.has(plain)) ?? NO_WORD_TOKEN;
        if (
          words
            .slice(afterColumn, nextWord.at + 1)
            .some((wordBetween) => isWordBreakAt(words, wordBetween.at) && wordBetween.said !== '-' && wordBetween.said !== '!') &&
          isSingleWordValueOf(column, nextWord.plain) &&
          isColumnOrValueAt(being, nextWord.at)
        )
          notPlaced.push(...words.slice(word.at, nextWord.at + 1));
        ((columnForKnownWords = column), resetCurrentColumn());
        continue;
      } else if (havingWord !== null && (negationWord === null || negationWord.at < havingWord.at)) {
        if (hasZeroValues(column)) notPlaced.push(havingWord);
        ((negation = null), addValuesFor(column, blankValuesOfColumn(column), negationWord === null));
      } else if (havingWord === null && saysNoOrWithout) {
        if (hasZeroValues(column)) notPlaced.push(negationWord!);
        ((negation = null), addValuesFor(column, blankValuesOfColumn(column)));
      } else if (!isSameColumn) {
        notPlaced.push(...words.slice(word.at, afterColumn));
        for (let nameWord of words.slice(word.at, afterColumn)) wordsNamingColumns.add(nameWord);
        columnForKnownWords = column;
      }
      resetCurrentColumn();
    } else if (
      valueNamedSure !== null &&
      !isValueAsLongAsColumn &&
      (valueNamedSure.mayMeanMore === !1 ||
        (valueNamedSure.mayMeanMore === 'unlessTypedPlainly' &&
          isTypedPlainly &&
          valueNamedSure.isExact &&
          negation === null) ||
        columnOfLastTest === valueNamedSure.column ||
        columnNamedAt(holds, words, at + valueNamedSure.wordCount)?.column === valueNamedSure.column)
    )
      (addValuesFor(valueNamedSure.column, valueNamedSure.values), (at += valueNamedSure.wordCount));
    else if (valueNamedSure !== null)
      (notPlaced.push(...words.slice(at, at + valueNamedSure.wordCount)),
        resetCurrentColumn(),
        (at += valueNamedSure.wordCount));
    else if (sortByPhrase !== void 0 && isSortPhraseAt(being, at)) at = readSortAt(at + sortByPhrase.length);
    else if (superlative !== null)
      (addSortKeys([superlative.key], at, at + superlative.wordCount), (at += superlative.wordCount));
    else if (largestBy !== null && largestBy.condition !== null)
      (addCondition(largestBy.column, largestBy.condition), (at += largestBy.wordCount));
    else if (bareCondition !== null) {
      let followsColumn = atAfterColumn === at && lastColumn !== null && !isPeopleColumn(lastColumn);
      if (bareCondition.column.kind === 'date' && followsColumn) notPlaced.push(word);
      at = placeTest(
        bareCondition.column,
        {
          kind: 'condition',
          ...bareCondition,
        },
        at,
      );
    } else if (sortByPhrase !== void 0) at = readSortAt(at + sortByPhrase.length);
    else if (SORT_VERBS.has(word.plain)) {
      if (columnNamedAt(holds, words, at + 1, 'evenIfUnsure') !== null) at = readSortAt(at + 1);
      else ((pendingSortVerb = word), resetCurrentColumn(), (at += 1));
    } else if (sortDirectionAfter !== void 0 && lastColumn !== null) {
      let sortKey: SortKeyOfColumn = {
        c: lastColumn.c,
        direction: sortDirectionAfter[1],
      };
      (addSortKeys([sortKey], at, at + sortDirectionAfter[0].length), (at += sortDirectionAfter[0].length));
    } else {
      let [firstValueNamed] = valuesNamedAt(holds, words, at, {
        only: null,
        rather: currentColumn,
      });
      for (let valueWord of words.slice(at, at + (firstValueNamed?.wordCount ?? 0))) partialValueWords.add(valueWord);
      let saysShowMe = word.plain === 'me' && SHOW_VERBS.has(words[at - 1]?.plain ?? ''),
        isBeforeBut = words[at + 1]?.plain === 'but',
        isAfterAllOrAnyone = ALL_WORDS.has(words[at - 1]?.plain ?? '') || ANYONE_WORDS.has(words[at - 1]?.plain ?? ''),
        uncheckedColumn = !(word.plain.startsWith('un') && word.plain.length > 5)
          ? void 0
          : holds.columns.find(
              ({ kind, name }) => kind === 'checkbox' && plainWordsOf(name ?? '').join(' ') === word.plain.slice(2),
            );
      if (word.plain === 'assigned') {
        let phraseStart = words[at - 1]?.plain === 'date' ? at - 1 : at,
          followsBlankAsk = [1, 2, 3].some((wordCount) =>
            [at, phraseStart].some((end) => {
              let named = columnNamedAt(holds, words, end - wordCount, 'evenAWord');
              return named?.wordCount === wordCount && asksByColumn.get(named.column.c)?.oneOf.includes(null) === !0;
            }),
          ),
          isOfPeopleColumn =
            currentColumn !== null && isPeopleColumn(currentColumn) && !LIST_JOINERS.has(words[at - 1]?.plain ?? ''),
          namesPersonAfter = isUnassignedValueAt(being, at + 1);
        if (!namesPersonAfter && !isOfPeopleColumn && !followsBlankAsk) (notPlace(word), resetCurrentColumn());
        if (namesPersonAfter) resetCurrentColumn();
        at += namesPersonAfter && words[at + 1]?.plain === 'to' ? 2 : 1;
        continue;
      }
      if (uncheckedColumn !== void 0 && negation === null) {
        (noteNegation(word), addValuesFor(uncheckedColumn, [CHECKED_BOOLEAN_VALUE]), resetCurrentColumn(), (at += 1));
        continue;
      }
      let isNoBeforeName = (word.plain === 'no' || word.plain === 'not') && isColumnOrValueAt(being, at + 1),
        isNotAssignedTo = word.plain === 'not' && words[at + 1]?.plain === 'assigned' && isUnassignedValueAt(being, at + 2),
        unassignedLength = isNoBeforeName || isNotAssignedTo ? 0 : unassignedPhraseLengthAt(words, at),
        emptyColumn = EMPTY_WORDS.has(word.plain) ? rangeColumnAt(being, at + 1) : null;
      if (unassignedLength > 0) {
        let [onlyPeopleColumn, ...otherPeopleColumns] = holds.columns.filter(isPeopleColumn),
          peopleColumn =
            currentColumn !== null && isPeopleColumn(currentColumn) ? currentColumn : otherPeopleColumns.length === 0 ? onlyPeopleColumn : void 0,
          wordAfterPhrase = words[at + unassignedLength],
          endsPhrase =
            wordAfterPhrase === void 0 || isFillerWord(wordAfterPhrase) || TASK_NOUNS.has(wordAfterPhrase.plain),
          isFollowedByIsHas =
            IS_HAS_WORDS.has(wordAfterPhrase?.plain ?? '') ||
            (POSSESSIVE_ONES_WORDS.has(words[at + unassignedLength - 1]?.plain ?? '') && !endsPhrase);
        if (peopleColumn === void 0 || isFollowedByIsHas || isNegated(peopleColumn))
          (notPlaced.push(...words.slice(at, at + unassignedLength)), resetCurrentColumn());
        else addValuesFor(peopleColumn, blankValuesOfColumn(peopleColumn));
        at += unassignedLength;
        continue;
      }
      if (emptyColumn !== null) {
        if (isNegated(emptyColumn.column))
          (notPlaced.push(...words.slice(at, at + 1 + emptyColumn.wordCount)), resetCurrentColumn());
        else addValuesFor(emptyColumn.column, [null]);
        at += 1 + emptyColumn.wordCount;
        continue;
      }
      let isAfterOr = words[at - 1]?.plain === 'or' && currentColumn?.kind !== 'checkbox';
      if (currentColumn !== null && isAfterOr && !isNegated(currentColumn) && BLANK_WORDS.has(word.plain)) {
        (addValuesFor(currentColumn, NONE_OR_ANY_WORDS.has(word.plain) ? blankValuesOfColumn(currentColumn) : [null]),
          (at += 1));
        continue;
      }
      if (FIRST_PERSON_WORDS.has(word.plain) && !saysShowMe) {
        let [viewerColumn, ...otherViewerColumns] = holds.columns.filter((candidate) => valuesOfUserInColumn(candidate, viewerId).length > 0);
        if (viewerColumn === void 0 || otherViewerColumns.length > 0) notPlaced.push(word);
        else addValuesFor(viewerColumn, valuesOfUserInColumn(viewerColumn, viewerId));
      } else if (NEGATING_WORDS.has(word.plain) || EXCLUDE_VERBS.has(word.plain) || (word.plain === 'but' && isAfterAllOrAnyone))
        noteNegation(word);
      else if (wordsMatchAt(words, at, ['leave', 'out'])) (noteNegation(word), (at += 1));
      else if (LIST_JOINERS.has(word.plain)) noteJoiner(word);
      else {
        let isBeforeNegation =
            NEGATING_WORDS.has(words[at + 1]?.plain ?? '') &&
            (word.plain === 'but' || HAVING_WORDS.has(word.plain)) &&
            columnNamedAt(holds, words, at + 1) === null,
          isFillerAlsoValue = QUESTION_FILLER_WORDS.has(word.plain) && holds.columns.some((candidate) => isSingleWordValueOf(candidate, word.plain)),
          isButBeforeColumn =
            word.plain === 'but' &&
            lastColumn !== null &&
            !asksForAll &&
            columnNamedAt(holds, words, at + 1) !== null,
          isPassedOver = !isFillerAlsoValue && (isFillerWord(word) || TASK_NOUNS.has(word.plain) || saysShowMe || isBeforeNegation || isButBeforeColumn),
          isToBeforeValue =
            word.plain === 'to' &&
            currentColumn !== null &&
            valueNamedAt(holds, words, at + 1, {
              only: currentColumn,
              rather: null,
            }) !== null;
        if (((columnForKnownWords = columnNamedAt(holds, words, at, 'evenAWord')?.column ?? columnForKnownWords), isBeforeNegation))
          resetCurrentColumn();
        else if (HAVING_WORDS.has(word.plain)) havingWord = word;
        else if (
          ALL_WORDS.has(word.plain) ||
          (ANYONE_WORDS.has(word.plain) && (isBeforeBut || !LIST_JOINERS.has(words[at - 1]?.plain ?? '')))
        )
          asksForAll = !0;
        else if (!isPassedOver || isRangeWordFor(word, lastColumn) || isToBeforeValue) notPlace(word);
        if (isRangeWordFor(word, lastColumn)) columnForKnownWords = lastColumn;
        if (word.plain === YET_WORD || (word.plain === 'still' && NEGATING_WORDS.has(words[at + 1]?.plain ?? '')))
          yetWord ??= word;
        resetCurrentColumn();
      }
      at += 1;
    }
  }
  if ((endClause(), pendingSortVerb !== null && sortBy.length === 0)) notPlaced.push(pendingSortVerb!);
  let excludesLastOption = ({ c, optionsOfDropdown }: ColumnHolds) => {
    let excludedTexts = (asksByColumn.get(c)?.noneOf ?? []).filter(
      (value): value is Extract<ValueContents, { kind: 'text' }> => value?.kind === 'text',
    );
    return excludedTexts.length === 0 || excludedTexts.some((value) => value.value === optionsOfDropdown?.at(-1));
  };
  if (yetWord !== null && !holds.columns.every((column) => isPeopleColumn(column) || excludesLastOption(column)))
    notPlaced.push(yetWord);
  let hasSeveralAsksInColumn = [...asksByColumn.values()].some(
      ({ oneOf, noneOf, meets }) => Number(oneOf.length > 0) + Number(noneOf.length > 0) + meets.length > 1,
    ),
    emojiNotPlaced = emojiConditionsOf(being, asksByColumn, sortBy);
  if (wordsNotPlacedSet.size > 0 || hasSeveralAsksInColumn || emojiNotPlaced.length > 0)
    return readFilterWords(being, {
      withNoPlace: wordsNotPlacedSet,
      emojiWithNoPlace: emojiNotPlaced,
      isAtOdds: hasSeveralAsksInColumn,
      headersAlone: wordsNamingColumns,
      awaitHeader: partialValueWords,
      awaitsCondition: columnForKnownWords,
      endOfNotSure: unreadConditionWord,
      digits: numberParts,
    });
  let filter = filterOfEntries(filterClausesOfAsks(asksByColumn));
  if (filter === null && sortBy.length === 0 && !asksForAll) return FILTER_WORDS_NOT_READ;
  return {
    kind: 'read',
    asked: {
      filter,
      sortBy,
    },
  };
}

export function readFilterWords(
  being: WordsBeingRead,
  {
    withNoPlace,
    emojiWithNoPlace,
    isAtOdds,
    headersAlone,
    awaitHeader,
    awaitsCondition,
    endOfNotSure,
    digits,
  }: FilterWordsLeftOver,
): WordsReadAsFilter {
  let { typed, table, words, today, given } = being,
    unplacedWords = [...withNoPlace];
  unplacedWords.sort((one, other) => one.at - other.at);
  let isWordFinished = (word: TypedWord) => COMMAND_WORDS.has(word.plain) || word !== words.at(-1) || /\s$/.test(typed),
    knownWords = knownWordsForColumn(awaitsCondition, today),
    knownWordsUsed = given !== null && knownWords === TEXT_TEST_WORDS ? null : knownWords,
    leadingWordSets = (given === null ? table.columns : [given]).map(leadingNameWordsOf),
    mayBeOnItsWay = (word: TypedWord) =>
      COMMAND_WORDS.has(word.plain) ||
      (given === null && WORDS_NOT_TAKEN_AS_VALUES.has(word.plain)) ||
      headersAlone.has(word) ||
      leadingWordSets.some((leadingWords) => leadingWords.has(word.plain)) ||
      awaitHeader.has(word) ||
      (EMPTY_WORDS.has(word.plain) && word !== words.at(-1) && isEndOfColumnWords(being, word.at + 1)) ||
      (knownWordsUsed !== null &&
        word !== endOfNotSure &&
        (knownWordsUsed.has(word.plain) || (knownWordsUsed !== TEXT_TEST_WORDS && /^-?[\d.]/.test(word.plain)))),
    [trailingUnplaced, wordAt] = [0, words.length - 1];
  for (; wordAt >= 0 && trailingUnplaced < unplacedWords.length; wordAt -= 1) {
    let { plain } = words[wordAt] ?? NO_WORD_TOKEN;
    if (withNoPlace.has(words[wordAt] ?? NO_WORD_TOKEN)) trailingUnplaced += 1;
    else if (!FILTER_FILLER_WORDS.has(plain) && !LIST_JOINERS.has(plain)) break;
  }
  let isOnItsWay =
      !digits.areSomeLeftAsTheyStand &&
      !(digits.hasDecimalComma && unplacedWords.some(({ said }) => /^-?\d*,\d+$/.test(said))) &&
      (unplacedWords.length > 0 || (emojiWithNoPlace.length > 0 && !isAtOdds)) &&
      emojiWithNoPlace.every((emoji) => isColumnEmoji(table, emoji)) &&
      trailingUnplaced === unplacedWords.length &&
      unplacedWords.every((unplaced) => mayBeOnItsWay(unplaced) || !isWordFinished(unplaced)),
    wordGroups: TypedWord[][] = [];
  for (let unplaced of unplacedWords)
    if (wordGroups.at(-1)?.at(-1)?.at === unplaced.at - 1) wordGroups.at(-1)?.push(unplaced);
    else wordGroups.push([unplaced]);
  let isKnownWord = (word: TypedWord) =>
      !word.isInQuotes &&
      (COMMAND_WORDS.has(word.plain) ||
        headersAlone.has(word) ||
        BLANK_WORDS.has(word.plain) ||
        FILLED_WORDS.has(word.plain) ||
        word.plain === 'but' ||
        EXCLUDE_VERBS.has(word.plain) ||
        word.plain === 'assigned'),
    withEmojiNotPlaced = (texts: string[]) => [...texts, ...emojiWithNoPlace.filter((emoji) => !texts.some((text) => text.includes(emoji)))];
  return {
    kind: 'notRead',
    wordsNotPlaced: withEmojiNotPlaced(wordGroups.map(textOfWords)),
    wordsNotKnown: withEmojiNotPlaced(wordGroups.filter((group) => !group.every(isKnownWord)).map(textOfWords)),
    isOnItsWay,
  };
}
export const CHECKED_BOOLEAN_VALUE: ValueContents = {
  kind: 'boolean',
  value: true,
};
export const filterValueKey = (filterValue: ValueContents | null): string =>
  filterValue === null ? '' : `${filterValue.kind} ${filterValue.value}`;
export const numbersOfCondition = (condition: CellCondition | null): number[] =>
  (condition?.kind === 'numberIs'
    ? [condition.operand]
    : condition?.kind === 'numberIsBetween'
      ? [condition.oneEnd, condition.otherEnd]
      : []
  ).flatMap((operand) => (operand.kind === 'number' ? [operand.number] : []));
export const isSuperlativeFor = (column: ColumnHolds, superlative: string): boolean =>
  measureOfColumn(column) === (DATE_SUPERLATIVES.has(superlative) ? 'days' : 'numbers') && !isRankColumn(column);
export const sortDirectionAt = (
  words: readonly TypedWord[],
  at: number,
  column: ColumnHolds | null,
): PhraseMeaning<SortDirection> | undefined =>
  [...SORT_DIRECTION_PHRASES, ...(column !== null && measureOfColumn(column) !== null && !isRankColumn(column) ? RANGE_DIRECTION_PHRASES : [])].find(
    ([phrase]) => wordsMatchAt(words, at, phrase),
  );
export const isFillerWord = ({ plain }: TypedWord): boolean => FILTER_FILLER_WORDS.has(plain) || QUESTION_FILLER_WORDS.has(plain);
export const SORT_LIST_WORDS = new Set<string>([...SORT_KEY_JOINERS, 'by', 'the']);
export const isRangeWordFor = (word: TypedWord, column: ColumnHolds | null): boolean =>
  (word.plain === 'to' || word.isAfterHyphen) && column !== null && measureOfColumn(column) !== null;
export const textOfWords = (words: readonly TypedWord[]): string =>
  words.map(({ said, gap }, index) => (index === 0 ? said : gap + said)).join('');
export const FILTER_WORDS_NOT_READ: WordsReadAsFilter = {
  kind: 'notRead',
  wordsNotPlaced: [],
  wordsNotKnown: [],
  isOnItsWay: false,
};
