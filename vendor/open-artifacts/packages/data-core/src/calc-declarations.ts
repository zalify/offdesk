/**
 * Reads `dash.calc("<id>", {inputs: [...], …})` declarations out of a page script without running it. Only what is
 * written literally counts: the id, and the quoted ids in the declaration's own `inputs` list. Anything decided while
 * the page runs (a spread, a computed key, inputs built in code) is left for the page to report.
 */

import { OPENERS, closingOf, tokenizeScript, type Token } from './script-tokens.ts';

/** The entries of the bracket opened at `open`, each as the range of tokens between top-level commas. */
function entriesOf(tokens: readonly Token[], open: number): [number, number][] {
  const close = closingOf(tokens, open);
  const entries: [number, number][] = [];
  let from = open + 1;
  for (let at = open + 1; at < close; at++) {
    const token = tokens[at] as Token;
    if (token.kind === 'punct' && OPENERS[token.text] !== undefined) at = closingOf(tokens, at);
    else if (token.kind === 'punct' && token.text === ',') {
      entries.push([from, at]);
      from = at + 1;
    }
  }
  if (from < close) entries.push([from, close]);
  return entries;
}

const isPunct = (token: Token | undefined, text: string): boolean => token?.kind === 'punct' && token.text === text;

/** The ids quoted in an `inputs` list's value, or none when the value isn't a written list. */
function listedIds(tokens: readonly Token[], from: number, to: number): string[] {
  if (!isPunct(tokens[from], '[') || closingOf(tokens, from) !== to - 1) return [];
  return entriesOf(tokens, from).flatMap(([start, end]) => {
    const token = tokens[start];
    return end - start === 1 && token?.kind === 'string' ? [token.text] : [];
  });
}

/** The inputs a declaration object lists itself; a later spread or computed key may replace them, so it gives none. */
function declaredInputs(tokens: readonly Token[], open: number): string[] {
  let inputs: string[] = [];
  for (const [start, end] of entriesOf(tokens, open)) {
    const first = tokens[start];
    if (isPunct(first, '...')) {
      inputs = [];
      continue;
    }
    let key: string | undefined;
    let colon = start + 1;
    if (first?.kind === 'name' || first?.kind === 'string') key = first.text;
    else if (isPunct(first, '[')) {
      const close = closingOf(tokens, start);
      const inner = tokens[start + 1];
      key = close === start + 2 && inner?.kind === 'string' ? inner.text : undefined;
      if (key === undefined) {
        inputs = [];
        continue;
      }
      colon = close + 1;
    }
    if (key !== 'inputs') continue;
    inputs = isPunct(tokens[colon], ':') ? listedIds(tokens, colon + 1, end) : [];
  }
  return inputs;
}

const isText = (token: Token | undefined, kind: 'name' | 'string', text: string): boolean => token?.kind === kind && token.text === text;

/** The index of the `(` after `dash.calc` / `dash["calc"]` starting at `at`, or -1 when the name there is no such call. */
function calcCallAt(tokens: readonly Token[], at: number): number {
  if (!isText(tokens[at], 'name', 'dash') || isPunct(tokens[at - 1], '.')) return -1;
  let open = -1;
  if (isPunct(tokens[at + 1], '.') && isText(tokens[at + 2], 'name', 'calc')) open = at + 3;
  else if (isPunct(tokens[at + 1], '[') && isText(tokens[at + 2], 'string', 'calc') && isPunct(tokens[at + 3], ']')) open = at + 4;
  return open !== -1 && isPunct(tokens[open], '(') ? open : -1;
}

/** Each `dash.calc` a script declares with a written id, mapped to the inputs its declaration lists. */
export function readCalcDeclarations(script: string): Map<string, string[]> {
  const calcs = new Map<string, string[]>();
  if (!script.includes('calc')) return calcs;
  const tokens = tokenizeScript(script);
  for (let at = 0; at < tokens.length; at++) {
    const open = calcCallAt(tokens, at);
    if (open === -1) continue;
    const [first, second] = entriesOf(tokens, open);
    const idToken = first !== undefined && first[1] - first[0] === 1 ? tokens[first[0]] : undefined;
    if (idToken?.kind !== 'string') continue;
    const written = second !== undefined && isPunct(tokens[second[0]], '{') && closingOf(tokens, second[0]) === second[1] - 1;
    calcs.set(idToken.text, written && second !== undefined ? declaredInputs(tokens, second[0]) : []);
  }
  return calcs;
}
