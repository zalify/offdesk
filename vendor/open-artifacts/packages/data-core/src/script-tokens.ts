/** A page script read as tokens without running it: names, quoted texts, punctuation, and other values. */

export type Token =
  | { kind: 'name'; text: string; start: number }
  | { kind: 'string'; text: string; start: number }
  | { kind: 'punct'; text: string; start: number }
  | { kind: 'value'; start: number };

const KEYWORDS_BEFORE_EXPRESSION = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);

const SIMPLE_ESCAPES: Readonly<Record<string, string>> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' };

const isNameStart = (char: string): boolean => /[\p{L}_$]/u.test(char);
const isNamePart = (char: string): boolean => /[\p{L}\p{N}_$\u200c\u200d]/u.test(char);

/** A quoted text's value: the common escapes undone, anything else kept as the character after the backslash. */
function unescape(body: string): string {
  return body.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|\r\n|[\s\S])/g, (_, escape: string) => {
    if (escape.startsWith('u{')) return String.fromCodePoint(parseInt(escape.slice(2, -1), 16));
    if (escape.length > 1 && (escape[0] === 'u' || escape[0] === 'x')) return String.fromCharCode(parseInt(escape.slice(1), 16));
    if (escape === '\n' || escape === '\r' || escape === '\r\n' || escape === '\u2028' || escape === '\u2029') return '';
    return SIMPLE_ESCAPES[escape] ?? escape;
  });
}

/** Whether a `/` after `previous` starts a regular expression (rather than dividing). */
function slashStartsRegex(previous: Token | undefined): boolean {
  if (previous === undefined) return true;
  if (previous.kind === 'name') return KEYWORDS_BEFORE_EXPRESSION.has(previous.text);
  if (previous.kind === 'punct') return !(previous.text === ')' || previous.text === ']' || previous.text === '}');
  return false;
}

/** The script as tokens; comments, regular expressions and template text are passed over. Stops at text it can't read. */
export function tokenizeScript(script: string): Token[] {
  const tokens: Token[] = [];
  // Each open `{`, and each `${` inside a template (whose `}` goes back to the template's text).
  const braces: ('brace' | 'template')[] = [];
  let index = 0;

  const readTemplate = (from: number): { end: number; closed: 'tick' | 'expression' | null; text: string } => {
    let at = from;
    while (at < script.length) {
      const char = script[at];
      if (char === '\\') at += 2;
      else if (char === '`') return { end: at + 1, closed: 'tick', text: script.slice(from, at) };
      else if (char === '$' && script[at + 1] === '{') return { end: at + 2, closed: 'expression', text: '' };
      else at++;
    }
    return { end: script.length, closed: null, text: '' };
  };

  const continueTemplate = (from: number, start: number, whole: boolean): number => {
    const part = readTemplate(from);
    if (part.closed === null) return script.length;
    if (part.closed === 'expression') braces.push('template');
    tokens.push(whole && part.closed === 'tick' ? { kind: 'string', text: unescape(part.text), start } : { kind: 'value', start });
    return part.end;
  };

  while (index < script.length) {
    const char = script[index] as string;
    const next = script[index + 1];
    if (/\s/.test(char)) {
      index++;
    } else if (char === '/' && next === '/') {
      const end = script.slice(index).search(/[\n\r\u2028\u2029]/);
      index = end === -1 ? script.length : index + end;
    } else if (char === '/' && next === '*') {
      const end = script.indexOf('*/', index + 2);
      index = end === -1 ? script.length : end + 2;
    } else if (char === '"' || char === "'") {
      let at = index + 1;
      while (at < script.length && script[at] !== char && script[at] !== '\n') at += script[at] === '\\' ? 2 : 1;
      if (script[at] !== char) break;
      tokens.push({ kind: 'string', text: unescape(script.slice(index + 1, at)), start: index });
      index = at + 1;
    } else if (char === '`') {
      index = continueTemplate(index + 1, index, true);
    } else if (char === '/' && slashStartsRegex(tokens.at(-1))) {
      let at = index + 1;
      let inClass = false;
      while (at < script.length && script[at] !== '\n') {
        const c = script[at];
        if (c === '\\') at++;
        else if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) break;
        at++;
      }
      if (script[at] !== '/') break;
      at++;
      while (at < script.length && isNamePart(script[at] as string)) at++;
      tokens.push({ kind: 'value', start: index });
      index = at;
    } else if (isNameStart(char) || char === '\\') {
      let at = index + 1;
      while (at < script.length && (isNamePart(script[at] as string) || script[at] === '\\')) at++;
      tokens.push({ kind: 'name', text: script.slice(index, at), start: index });
      index = at;
    } else if (/[0-9]/.test(char) || (char === '.' && /[0-9]/.test(next ?? ''))) {
      let at = index + 1;
      while (at < script.length && /[\w.]/.test(script[at] as string)) at++;
      tokens.push({ kind: 'value', start: index });
      index = at;
    } else if (char === '.' && next === '.' && script[index + 2] === '.') {
      tokens.push({ kind: 'punct', text: '...', start: index });
      index += 3;
    } else if (char === '}' && braces.at(-1) === 'template') {
      braces.pop();
      index = continueTemplate(index + 1, index, false);
    } else {
      if (char === '{') braces.push('brace');
      else if (char === '}') braces.pop();
      tokens.push({ kind: 'punct', text: char, start: index });
      index++;
    }
  }
  return tokens;
}

export const OPENERS: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' };

/** Where the bracket opened at `open` closes (its index), or the token count when it never does. */
export function closingOf(tokens: readonly Token[], open: number): number {
  let depth = 0;
  for (let at = open; at < tokens.length; at++) {
    const token = tokens[at] as Token;
    if (token.kind !== 'punct') continue;
    if (OPENERS[token.text] !== undefined) depth++;
    else if (token.text === ')' || token.text === ']' || token.text === '}') {
      depth--;
      if (depth === 0) return at;
    }
  }
  return tokens.length;
}
