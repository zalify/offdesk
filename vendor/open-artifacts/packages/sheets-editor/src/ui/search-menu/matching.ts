import type { ReactNode } from 'react';
import type { IconName } from '../../kit/icon.tsx';
import type { ToolCost } from '../../tools/insert-tools.ts';
import { foldWordForMatch, textWordsOf } from '../../formulas/word-tokens.ts';
/** What a command acts on, which decides how the search menu ranks and groups it. */
export type CommandActsOn = 'cells' | 'activeCell' | 'sheet' | 'file' | 'view' | 'opens' | 'goesTo' | 'handsOver';
/** Where a command that opens something can also be found. */
export type CommandHome = 'toolbar' | 'topBar' | 'sheetTab' | 'pane';
/** What the search of commands reads of a command. */
export interface SearchableCommand {
  id: string;
  label: string;
  /** The label the command had under the tool's former name, shown when that name is searched for. */
  formerLabel?: string;
  otherWords?: readonly string[];
  /** What the command acts on; rows found by a search of their own, such as number formats, may not say. */
  actsOn?: CommandActsOn;
  home?: CommandHome;
  whyNot: string | null;
  isTicked?: boolean;
  isWeighty?: boolean;
  /** The command acts on the whole file, so it ranks after commands on the cells or the sheet. */
  isForWholeFile?: boolean;
}
/** A command the menus and the search field list as a row, and run when it is taken. */
export interface MenuCommand extends SearchableCommand {
  actsOn: CommandActsOn;
  icon: IconName | ReactNode;
  keys?: string;
  keepsOpen?: boolean;
  cost?: CommandCost;
  /** The row Enter would take. */
  isUnderEnter?: boolean;
  run(): void;
}
/** What taking a command costs, shown as its hint. */
export type CommandCost = ToolCost | { kind: 'becomesText' };
/** The words a command is found by: its label and its other words. */
export type CommandWords = Pick<SearchableCommand, 'label' | 'otherWords'>;
/** A text as the search compares it, and its words. */
export interface SearchForm {
  compared: string;
  words: string[];
}
/** A command found, with the place it ranks at (lower comes first). */
export interface RankedCommand<Command> {
  command: Command;
  place: number;
}
/** A command taken by Enter, and the words that were typed then. */
export interface RememberedCommand {
  id: string;
  words: string;
}
/** Whether a typed word matches a word of a command. */
export type WordMatcher = (word: string, otherWord: string) => boolean;
export function trimWordQuotes(word: string) {
  let [start, end] = [0, word.length];
  while (word[start] === "'") start += 1;
  while (end > start && word[end - 1] === "'") end -= 1;
  return word.slice(start, end);
}
export function dropStrayApostrophes(text: string) {
  let [kept, index] = ['', 0];
  while (index < text.length) {
    let next = index;
    while (text[next] === "'") next += 1;
    if (next === index) next += 1;
    else if (!isSearchWordChar(text[index - 1]) || !isSearchWordChar(text[next])) index = next;
    kept += text.slice(index, next);
    index = next;
  }
  return kept.trim();
}
export function searchFormOf(label: string): SearchForm {
  let cached = SEARCH_FORM_CACHE.get(label);
  if (cached !== void 0) return cached;
  if (SEARCH_FORM_CACHE.size >= SEARCH_FORM_CACHE_LIMIT) SEARCH_FORM_CACHE.clear();
  let compared = foldWordForMatch(label),
    entry = {
      compared,
      words: splitSearchWords(compared),
    };
  return (SEARCH_FORM_CACHE.set(label, entry), entry);
}
export function rankCommandMatch({ label, otherWords = [] }: CommandWords, query: string) {
  let [{ compared, words: labelWords }, queryWords] = [searchFormOf(label), splitSearchWords(query)];
  if (queryWords.length === 0) return null;
  if (compared === query) return MATCH_RANK_EXACT;
  let isOtherWordWhole =
    splitSearchWords(query).length > 1 && otherWords.some((otherWord) => searchFormOf(otherWord).compared === query);
  if (compared.startsWith(query) || isOtherWordWhole) return MATCH_RANK_PREFIX;
  let allQueryWordsIn = (wordsToSearch: readonly string[]) =>
    queryWords.every((queryWord) => wordsToSearch.some((word) => searchWordMatches(queryWord, word)));
  if (allQueryWordsIn(labelWords)) return 2;
  if (allQueryWordsIn([label, ...otherWords].flatMap((text) => searchFormOf(text).words))) return 3;
  return compared.includes(query) ? MATCH_RANK_SUBSTRING : null;
}
export function wordsWithout(words: readonly string[], removed: readonly string[]) {
  let remaining = [...words];
  for (let word of removed) {
    let index = remaining.indexOf(word);
    if (index !== -1) remaining.splice(index, 1);
  }
  return remaining;
}
export function distinctiveWordsOfCommands(commands: readonly (CommandWords & Pick<SearchableCommand, 'id'>)[]) {
  let wordsByStem = new Map<string, { words: string[]; count: number }>();
  for (let command of commands) {
    let [stem, words] = [commandIdStem(command.id), commandWordsOf(command)];
    let known = wordsByStem.get(stem);
    wordsByStem.set(stem, {
      words: known === undefined ? words : sharedWords(words, known.words),
      count: (known?.count ?? 0) + 1,
    });
  }
  return (command: CommandWords & Pick<SearchableCommand, 'id'>) => {
    let known = wordsByStem.get(commandIdStem(command.id));
    return command.id !== commandIdStem(command.id) && (known?.count ?? 0) > 1
      ? wordsWithout(commandWordsOf(command), known?.words ?? [])
      : commandWordsOf(command);
  };
}
export function commandPlaceRank(command: SearchableCommand, distance: number, queryWords: readonly string[], query: string) {
  let { label } = command,
    adjustedDistance =
      command.isForWholeFile !== !0 &&
      !isTickedVariant(command) &&
      label.includes(':') &&
      foldWordForMatch(label.slice(label.indexOf(':') + 1)) === query
        ? Math.min(distance, MATCH_RANK_PREFIX)
        : distance,
    tier = adjustedDistance <= MATCH_RANK_PREFIX || everyWordInCommand(command, queryWords) ? 0 : command.isForWholeFile === !0 ? 2 : 1,
    hasAllWords = queryWords.every((word) => commandWordsOf(command).includes(word));
  return (command.whyNot === null ? 0 : 1000) + tier * 100 + adjustedDistance * 10 + (hasAllWords ? 0 : 1);
}
export function keepVariantsTogether<Command extends SearchableCommand>(ranked: RankedCommand<Command>[]) {
  let samePlace = ranked.filter(({ place }) => place === ranked[0]?.place);
  const firstPlain = samePlace.find(({ command }) => !isTickedVariant(command));
  if (firstPlain === undefined) return ranked;
  let tickedBefore = samePlace.slice(0, samePlace.indexOf(firstPlain));
  let isSameStemVariant = ({ command: { id: otherId, label: otherLabel } }: RankedCommand<Command>) =>
    commandIdStem(otherId) === commandIdStem(firstPlain.command.id) &&
    wordsWithout(searchFormOf(otherLabel).words, searchFormOf(firstPlain.command.label).words).length === 0;
  let kept = [...tickedBefore.filter(isSameStemVariant), ...samePlace.slice(tickedBefore.length)];
  for (let moved of tickedBefore.filter((ticked) => !isSameStemVariant(ticked))) {
    let insertAt = kept
      .map(({ command }) => commandIdStem(command.id))
      .lastIndexOf(commandIdStem(moved.command.id));
    kept.splice(insertAt === -1 ? kept.length : insertAt + 1, 0, moved);
  }
  return [...kept, ...ranked.slice(samePlace.length)];
}
export function searchCommands<Command extends SearchableCommand>(commands: readonly Command[], query: string, limit: number): Command[] {
  let normalized = dropStrayApostrophes(foldWordForMatch(query));
  if (/^[=#]/.test(normalized)) return [];
  let queryWords = splitSearchWords(normalized),
    seen = new Set<string>(),
    found = commands.flatMap((command) => {
      let distance = seen.has(command.id) || seen.has(command.label) ? null : rankCommandMatch(command, normalized);
      return (
        seen.add(command.id).add(command.label),
        distance === null
          ? []
          : [
              {
                command,
                place: commandPlaceRank(command, distance, queryWords, normalized),
              },
            ]
      );
    }),
    stems = new Set(commands.map(({ id }) => commandIdStem(id))),
    stemsFound = new Set(
      found.flatMap(({ command: { id, whyNot } }) => (stems.has(id) && whyNot === null ? [id] : [])),
    ),
    distinctiveWordsOf = distinctiveWordsOfCommands(commands),
    matches = found.filter(
      ({ command }) =>
        command.id === commandIdStem(command.id) ||
        !stemsFound.has(commandIdStem(command.id)) ||
        anyWordMatches(queryWords, distinctiveWordsOf(command)),
    );
  matches.sort((first, second) => first.place - second.place);
  let ordered = keepVariantsTogether(matches),
    topStem = ordered[0] === void 0 ? null : commandIdStem(ordered[0].command.id);
  return ordered
    .filter(({ command: { id } }, index) => index < limit || commandIdStem(id) === topStem)
    .map(({ command }) => command);
}
export function everyWordInCommand({ label, otherWords = [] }: CommandWords, words: readonly string[]) {
  let isInOtherWords = (word: string) =>
    otherWords.some((otherWord) => {
      let [onlyWord, ...moreWords] = searchFormOf(otherWord).words;
      return moreWords.length === 0 && onlyWord !== undefined && isSameWordStem(word, onlyWord);
    });
  return words.every(
    (word) =>
      searchFormOf(label).words.some((labelWord) => isSameWordStem(word, labelWord)) || isInOtherWords(word),
  );
}
export const isSearchWordChar = (char: string | undefined) => char !== void 0 && /[\p{L}\p{M}\p{N}]/u.test(char);
export const splitSearchWords = (text: string): string[] =>
  textWordsOf(text)
    .map(trimWordQuotes)
    .filter((word: string) => word !== '');
export const SEARCH_FORM_CACHE = new Map<string, SearchForm>();
export const SEARCH_FORM_CACHE_LIMIT = 8000;
export const hasSearchWords = (query: string) => splitSearchWords(foldWordForMatch(query)).length > 0;
export const MATCH_RANK_EXACT = 0;
export const MATCH_RANK_PREFIX = 1;
export const MATCH_RANK_SUBSTRING = 4;
export const MATCH_RANK_OTHER_WORDS = 3;
export const searchWordMatches = (queryWord: string, labelWord: string) =>
  labelWord.startsWith(queryWord) || isSameWordStem(queryWord, labelWord);
export const isSameWordStem = (word: string, stem: string) =>
  word === stem || (stem.length > 3 && word.startsWith(stem) && word.length - stem.length <= 3) || (stem.length === 3 && word === `${stem}s`);
export const commandIdStem = (id: string) => {
  let parts = id.split('.');
  return parts.length > 2 ? parts.slice(0, -1).join('.') : id;
};
export const sharedWords = (words: readonly string[], otherWords: readonly string[]) => wordsWithout(words, wordsWithout(words, otherWords));
export const commandWordsOf = ({ label, otherWords = [] }: CommandWords) =>
  [label, ...otherWords].flatMap((text) => searchFormOf(text).words);
export const anyWordMatches = (queryWords: readonly string[], commandWords: readonly string[]) =>
  queryWords.some((queryWord) => commandWords.some((commandWord) => searchWordMatches(queryWord, commandWord)));
export const queryMatchesOtherWords = ({ otherWords = [] }: Pick<SearchableCommand, 'otherWords'>, query: string): boolean =>
  anyWordMatches(
    splitSearchWords(foldWordForMatch(query)),
    otherWords.flatMap((text) => searchFormOf(text).words),
  );
export const isTickedVariant = ({ id, isTicked }: Pick<SearchableCommand, 'id' | 'isTicked'>) => isTicked === true && id !== commandIdStem(id);
