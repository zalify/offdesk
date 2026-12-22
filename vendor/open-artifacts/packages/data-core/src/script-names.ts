/**
 * The names a page script declares at its top level, and the names it reads, found without running it. Page scripts
 * run one after another, each in its own function; these say which declarations a later script needs from an earlier
 * one. A miss only means a name isn't shared, so the reading errs toward listing too much.
 */

import { OPENERS, closingOf, tokenizeScript, type Token } from './script-tokens.ts';

const DECLARES = new Set(['const', 'let', 'var']);
/** Words that start another statement: an initializer that didn't end with `;` ends at one of them. */
const STATEMENT_WORDS = new Set(['const', 'let', 'var', 'function', 'class', 'if', 'for', 'while', 'do', 'return', 'throw', 'try', 'switch']);

const punctIs = (token: Token | undefined, text: string): boolean => token?.kind === 'punct' && token.text === text;
const opens = (token: Token | undefined): boolean => token?.kind === 'punct' && OPENERS[token.text] !== undefined;
const afterDot = (tokens: readonly Token[], at: number): boolean => punctIs(tokens[at - 1], '.');

/** Past a `= default` at `at` (when there is one): the next `,` or `end` outside brackets. */
function pastDefault(tokens: readonly Token[], at: number, end: number): number {
  if (!punctIs(tokens[at], '=')) return at;
  let index = at + 1;
  while (index < end && !punctIs(tokens[index], ',')) index = opens(tokens[index]) ? closingOf(tokens, index) + 1 : index + 1;
  return index;
}

/** Adds the names a binding (a name, or an object or array pattern) at `at` binds; returns the index after it. */
function bind(tokens: readonly Token[], at: number, names: string[]): number {
  const first = tokens[at];
  if (first?.kind === 'name') {
    names.push(first.text);
    return at + 1;
  }
  if (!punctIs(first, '{') && !punctIs(first, '[')) return at + 1;
  const end = closingOf(tokens, at);
  const object = punctIs(first, '{');
  let index = at + 1;
  while (index < end) {
    const token = tokens[index];
    if (punctIs(token, ',') || punctIs(token, '...')) {
      index++;
      continue;
    }
    if (object) {
      const keyEnd = punctIs(token, '[') ? closingOf(tokens, index) + 1 : index + 1;
      if (punctIs(tokens[keyEnd], ':')) index = bind(tokens, keyEnd + 1, names);
      else {
        if (token?.kind === 'name') names.push(token.text);
        index = keyEnd;
      }
    } else index = bind(tokens, index, names);
    index = pastDefault(tokens, index, end);
  }
  return end + 1;
}

/** Adds the names of a `const` / `let` / `var` list starting at `at`; returns where the list ends. */
function declare(tokens: readonly Token[], at: number, names: string[]): number {
  let index = bind(tokens, at, names);
  for (;;) {
    if (punctIs(tokens[index], '=')) {
      index++;
      while (index < tokens.length) {
        const token = tokens[index];
        if (punctIs(token, ',') || punctIs(token, ';') || (token?.kind === 'name' && STATEMENT_WORDS.has(token.text) && !afterDot(tokens, index))) break;
        index = opens(token) ? closingOf(tokens, index) + 1 : index + 1;
      }
    }
    if (!punctIs(tokens[index], ',')) return index;
    index = bind(tokens, index + 1, names);
  }
}

/** The names a script declares at its top level (`const`, `let`, `var`, `function`, `class`), in order, once each. */
export function readTopLevelNames(script: string): string[] {
  const tokens = tokenizeScript(script);
  const names: string[] = [];
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index] as Token;
    if (opens(token)) {
      index = closingOf(tokens, index) + 1;
      continue;
    }
    if (token.kind === 'name' && !afterDot(tokens, index)) {
      if (DECLARES.has(token.text) && (tokens[index + 1]?.kind === 'name' || punctIs(tokens[index + 1], '{') || punctIs(tokens[index + 1], '['))) {
        index = declare(tokens, index + 1, names);
        continue;
      }
      if (token.text === 'function' || token.text === 'class') {
        const named = punctIs(tokens[index + 1], '*') ? index + 2 : index + 1;
        const name = tokens[named];
        if (name?.kind === 'name' && name.text !== 'extends') names.push(name.text);
        index = named + 1;
        continue;
      }
    }
    index++;
  }
  return [...new Set(names)];
}

/** Every name a script mentions outside property access (`a.name` doesn't count `name`). */
export function readMentionedNames(script: string): Set<string> {
  const tokens = tokenizeScript(script);
  const names = new Set<string>();
  tokens.forEach((token, at) => {
    if (token.kind === 'name' && !afterDot(tokens, at)) names.add(token.text);
  });
  return names;
}
