/**
 * Whether a score's code still works once a scene leaves the timeline. The score reads each scene's start from `T`
 * (`T.id`, `T?.id`, `T['id']`); a scene that is gone has none. Some uses survive that: a comparison that then comes out
 * false, or a whole argument of a score call that leaves the note out. Any other use (sums outside a call's time
 * fields, a value kept in a variable, a call of the score's own) would break the music, so the scene must stay.
 */

/** The score calls that skip a note whose time is missing. */
const SCORE_CALLS = new Set(['S.scene', 'S.note', 'S.chord', 'S.drum', 'S.drums', 'S.pattern', 'S.run', 'S.fx', 'S.ticks', 'S.tempo']);
/** A call's fields counted in time, where a sum with a missing scene start is dropped with the note. */
const TIME_FIELDS = ['t0', 'dur', 'beats', 'repeat'];

/** Whether the argument text starts with one of the time fields' names and its colon. */
function startsTimeField(text: string): boolean {
  const start = text.trimStart();
  const field = TIME_FIELDS.find((name) => start.startsWith(name));
  return field !== undefined && start.slice(field.length).trimStart().startsWith(':');
}

/** Characters a regular expression reads as more than themselves. */
const SPECIAL = '.*+?^${}()|[]\\';
const quoteRegExp = (text: string): string => [...text].map((char) => (SPECIAL.includes(char) ? `\\${char}` : char)).join('');

const LINE_ENDS = '\n\r\u2028\u2029';

/** Where a string or template literal starting at `at` ends; -1 when none closes there on the same terms. */
function literalEnd(code: string, at: number): number {
  const quote = code[at];
  if (quote !== "'" && quote !== '"' && quote !== '`') return -1;
  for (let index = at + 1; index < code.length; index++) {
    const char = code[index]!;
    if (char === '\\') {
      const next = code[index + 1];
      if (next === undefined || LINE_ENDS.includes(next)) return -1;
      index += 1;
    } else if (char === quote) return index + 1;
    else if (char === '\n' && quote !== '`') return -1;
  }
  return -1;
}

/** Where a comment starting at `at` ends; -1 when there is none (or a block comment never closes). */
function commentEnd(code: string, at: number): number {
  if (code[at] !== '/') return -1;
  if (code[at + 1] === '*') {
    const close = code.indexOf('*/', at + 2);
    return close === -1 ? -1 : close + 2;
  }
  if (code[at + 1] !== '/') return -1;
  const line = code.indexOf('\n', at);
  return line === -1 ? code.length : line;
}

/** The code with its comments blanked out (same length, line breaks kept); strings stay as they are. */
function withoutComments(code: string): string {
  let out = '';
  let at = 0;
  while (at < code.length) {
    const literal = literalEnd(code, at);
    const comment = literal === -1 ? commentEnd(code, at) : -1;
    if (literal !== -1) {
      out += code.slice(at, literal);
      at = literal;
    } else if (comment !== -1) {
      for (; at < comment; at++) out += code[at] === '\n' ? '\n' : ' ';
    } else {
      out += code[at];
      at += 1;
    }
  }
  return out;
}

/** Where the bracket opening at `at` closes (past the end when it does not). */
function closeOf(code: string, at: number): number {
  let depth = 0;
  for (let index = at; index < code.length; index++) {
    const char = code[index]!;
    if ('([{'.includes(char)) depth++;
    else if (')]}'.includes(char) && --depth === 0) return index + 1;
  }
  return code.length;
}

interface Surrounding {
  /** The name of the call the use is an argument of, or '' when it is in none (or a function body comes first). */
  call: string;
  /** Where the argument (or field) holding the use begins. */
  argument: number;
}

/** The call around the code at `at`: walks back past finished brackets and plain parentheses, objects and arrays. */
function surrounding(code: string, at: number): Surrounding {
  let depth = 0;
  let argument = -1;
  const done = (call: string): Surrounding => ({ call, argument: Math.max(0, argument) });
  for (let index = at - 1; index >= 0; index--) {
    const char = code[index]!;
    if (char === '>' && code[index - 1] === '=' && depth === 0) return done('');
    if (')]}'.includes(char)) {
      depth++;
      continue;
    }
    if ('([{'.includes(char)) {
      if (depth > 0) {
        depth--;
        continue;
      }
      const before = code.slice(0, index);
      const name = char === '(' ? /([\w$.]+)\s*$/.exec(before)?.[1] : undefined;
      if (char === '(' && name === undefined) continue;
      if (argument < 0) argument = index + 1;
      if (char === '{' && /(?:\)|=>)\s*$/.test(before)) return done('');
      if (char === '[' && /^\s*[.?[]/.test(code.slice(closeOf(code, index)))) return done('');
      if (name !== undefined) return done(name);
      continue;
    }
    if ((char === ',' || char === ';') && depth === 0 && argument < 0) argument = index + 1;
  }
  return done('');
}

/** Every place the code reads scene `sceneId`'s start from `T`. */
function sceneReads(code: string, sceneId: string): RegExpMatchArray[] {
  const id = quoteRegExp(sceneId);
  const dotted = isPlainName(sceneId) ? `\\??\\.${id}(?![\\w$])|` : '';
  // A computed `T[...]` may hold the id too, when the code names it in a string or as a key.
  const named = new RegExp(`(['"\`])${id}\\1`).test(code) || (dotted !== '' && new RegExp(`(?<![\\w$.])${id}\\s*:`).test(code));
  const computed = named ? `|\\[\\s*(?!['"\`\\d])(?:[^\\][]|\\[[^\\][]*\\])+\\]` : '';
  return [...code.matchAll(new RegExp(`(?<![\\w$.])T(?:${dotted}\\[\\s*(['"\`])${id}\\1\\s*\\]${computed})`, 'g'))];
}

const isWordChar = (char: string | undefined): boolean =>
  char !== undefined && ((char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z') || (char >= '0' && char <= '9') || char === '_' || char === '$');

/** A name the code can write after a dot: a letter, `_` or `$` first. */
const isPlainName = (text: string): boolean => text !== '' && !(text[0]! >= '0' && text[0]! <= '9') && [...text].every(isWordChar);

const SUMS = '-+*/%';
/** Code right after a read that does a sum with it (not `++`, `--` or a compound assignment). */
const sumAfter = (after: string): boolean => SUMS.includes(after[0] ?? ' ') && !'-+='.includes(after[1] ?? ' ');
/** Code right before a read that does a sum with it (not `++` or `--`). */
const sumBefore = (before: string): boolean => SUMS.includes(before.at(-1) ?? ' ') && !before.endsWith('++') && !before.endsWith('--');
/** A read on the left of `>` or `>=`. */
const greaterAfter = (after: string): boolean => after[0] === '>' && (after[1] !== '=' || after[2] !== '=');
/** A read on the right of `<` or `<=` (not `<<`, `=<` and the like). */
function lessBefore(before: string): boolean {
  const less = before.endsWith('<=') ? before.length - 2 : before.endsWith('<') ? before.length - 1 : -1;
  return less >= 0 && !'=<>!'.includes(before[less - 1] ?? ' ');
}
/** A read in brackets of its own, not in a call's. */
function groupedBefore(before: string): boolean {
  if (!before.endsWith('(')) return false;
  const last = before.slice(0, -1).trimEnd().at(-1);
  return !(isWordChar(last) || last === '.' || last === ')' || last === ']');
}

type ReadUse = 'harmless' | 'breaks';

function useOf(code: string, read: RegExpMatchArray): ReadUse {
  const at = read.index ?? 0;
  const before = code.slice(0, at).trimEnd();
  const after = code.slice(at + read[0].length).trimStart();
  const { call, argument } = surrounding(code, at);
  const inScoreCall = SCORE_CALLS.has(call);
  if (sumAfter(after) || sumBefore(before)) return inScoreCall && startsTimeField(code.slice(argument, at)) ? 'harmless' : 'breaks';
  if (greaterAfter(after) || lessBefore(before)) return 'harmless';
  if (inScoreCall && !groupedBefore(before) && /^[),\]}]/.test(after) && /[(,[:]$/.test(before)) return 'harmless';
  return 'breaks';
}

/** True when every read of the scene's start in this score code survives the scene leaving the timeline. */
export function scoreSurvivesScene(code: string, sceneId: string): boolean {
  const plain = withoutComments(code);
  return sceneReads(plain, sceneId).every((read) => useOf(plain, read) === 'harmless');
}
