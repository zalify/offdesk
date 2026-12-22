/** Search positions are offsets in DOM text. Each unit must occupy one UTF-16 slot after comparison. */
function simpleLetter(letter: string): string {
  const lower = letter.toLowerCase();
  if (lower.length !== 1) return letter;
  if (lower === '\u03c2') return '\u03c3';
  if (lower === '\u2019' || lower === '\u2018') return "'";
  if (lower === '\u201c' || lower === '\u201d') return '"';
  return lower;
}

const kana = (letter: string): boolean => letter >= '\u30a1' && letter <= '\u30f6';
const variant = /[\uff01-\uff9d\u1e00-\u1fff\u0451\u0401\u0386-\u03ce\u00c0-\u024f]/u;

function baseForm(letter: string): string {
  let value = letter;
  if (variant.test(letter)) {
    const base = letter.normalize('NFKD').replaceAll(/[\u0300-\u036f]/gu, '');
    if (base.length === 1 && base !== ' ') value = base;
  }
  return kana(value) ? String.fromCharCode(value.charCodeAt(0) - 0x60) : value;
}

function keyFor(raw: string, simple: boolean): string {
  // Treat surrogate pairs as two slots. Lowercase one unit at a time to avoid context-dependent lengths.
  if (!/[^\x00-\x7f]/.test(raw)) return raw.toLowerCase();
  return raw.replace(/[A-Z]+|[^\x00-\x7f]/g, (part: string, index: number) => {
    if (part.charCodeAt(0) < 128) return part.toLowerCase();
    const next = raw[index + 1];
    const keep = simple || next === '\uff9e' || next === '\uff9f';
    return simpleLetter(keep ? part : baseForm(part));
  });
}

function spaces(text: string): string {
  return text.replaceAll('\u00a0', ' ').replaceAll('\u2007', ' ').replaceAll('\u202f', ' ');
}

export interface Occurrence {
  start: number;
  end: number;
}

export function matcher(query: string, exact: boolean): (text: string) => Generator<Occurrence> {
  const pattern = spaces(query);
  const term = exact ? pattern : keyFor(pattern, false);
  const literal = exact ? pattern : keyFor(pattern, true);
  return function* (text) {
    if (!term || !text) return;
    const raw = spaces(text);
    const content = exact ? raw : keyFor(raw, false);
    let next = 0;
    let lastEnd = 0;
    while (next <= content.length - term.length) {
      const start = content.indexOf(term, next);
      if (start < 0) return;
      const end = start + term.length;
      // An accent or width variant must not hide an overlapping literal match.
      const same = exact || raw.startsWith(pattern, start) || keyFor(raw.slice(start, end), true) === literal;
      next = same ? end : start + 1;
      if (!same && start < lastEnd) continue;
      lastEnd = end;
      yield { start, end };
    }
  };
}
