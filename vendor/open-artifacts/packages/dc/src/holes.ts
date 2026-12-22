/**
 * Template holes: `{{ path }}`.
 *
 * Reads literals, lookups and simple conditions without compiling or
 * executing template code. Unsupported syntax is reported by `check`.
 */

/** A literal hole value. */
export type HoleLiteral = string | number | boolean | null | undefined;

/** A parsed hole. */
export type Hole =
  | { kind: 'path'; segments: string[]; raw: string }
  | { kind: 'literal'; value: HoleLiteral; raw: string }
  | { kind: 'condition'; read: (scopes: readonly Scope[]) => unknown; raw: string }
  | { kind: 'invalid'; raw: string };

/** A piece of interpolated text: literal text or a hole. */
export type Part = { kind: 'text'; text: string } | { kind: 'hole'; hole: Hole };

const HOLE = /\{\{([\s\S]*?)\}\}/g;
const PATH = /^[A-Za-z_$][\w$]*(\.[A-Za-z_$0-9][\w$]*)*$/;
const NUMBER = /^-?\d+(\.\d+)?$/;

/** Parses the inside of one `{{ … }}`. */
function scalar(raw: string): Hole {
  if (raw === 'true') return { kind: 'literal', value: true, raw };
  if (raw === 'false') return { kind: 'literal', value: false, raw };
  if (raw === 'null') return { kind: 'literal', value: null, raw };
  if (raw === 'undefined') return { kind: 'literal', value: undefined, raw };
  if (NUMBER.test(raw)) return { kind: 'literal', value: Number(raw), raw };
  if (/^'[^']*'$|^"[^"]*"$/.test(raw)) return { kind: 'literal', value: raw.slice(1, -1), raw };
  if (PATH.test(raw)) return { kind: 'path', segments: raw.split('.'), raw };
  return { kind: 'invalid', raw };
}


function property(value: unknown, key: unknown): unknown {
  if (value == null || (typeof key !== 'string' && typeof key !== 'number')) return undefined;
  return Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;
}

type Reader = (scopes: readonly Scope[]) => unknown;

/** Precedence from high to low: indexing, negation, equality. No calls or assignment. */
function condition(raw: string): Reader | null {
  const tokens = raw.match(/!==?|===?|-?\d+(?:\.\d+)?|[$A-Z_a-z][$\w]*|"[^"]*"|'[^']*'|\S/g) ?? [];
  if (tokens.length === 0 || tokens.length > 256) return null;
  let index = 0;
  function take(value: string): boolean {
    if (tokens[index] !== value) return false;
    ++index;
    return true;
  }
  function primary(): Reader | null {
    if (take('!')) {
      const read = primary();
      return read && ((scopes) => !read(scopes));
    }
    let read: Reader;
    if (take('(')) {
      const inside = compare();
      if (!inside || !take(')')) return null;
      read = inside;
    } else {
      const base = scalar(tokens[index++] ?? '');
      if (base.kind === 'invalid') return null;
      read = (scopes) => evaluateHole(base, scopes);
    }
    while (index < tokens.length) {
      const owner: Reader = read;
      if (take('.')) {
        const name = tokens[index++];
        if (!name || !/^(?:[$A-Z_a-z][$\w]*|\d+)$/.test(name)) return null;
        read = (scopes) => property(owner(scopes), name);
      } else if (take('[')) {
        const key = compare();
        if (!key || !take(']')) return null;
        read = (scopes) => property(owner(scopes), key(scopes));
      } else break;
    }
    return read;
  }
  function compare(): Reader | null {
    const left = primary();
    const op = tokens[index];
    if (!left || !op || !['==', '!=', '===', '!=='].includes(op)) return left;
    ++index;
    const right = primary();
    if (!right) return null;
    return (scopes) => {
      const a = left(scopes);
      const b = right(scopes);
      // Loose equality applies only to primitive fields. Do not coerce an object.
      const objects = (a !== null && typeof a === 'object') || (b !== null && typeof b === 'object');
      const same = op.length === 3 || objects ? a === b : a == b;
      return op[0] === '!' ? !same : same;
    };
  }
  const read = compare();
  return index === tokens.length ? read : null;
}

export function parseHole(inner: string): Hole {
  const raw = inner.trim();
  const simple = scalar(raw);
  if (simple.kind !== 'invalid' || !/[!=\[(]/.test(raw)) return simple;
  const read = condition(raw);
  return read ? { kind: 'condition', raw, read } : simple;
}

/** Parsed holes with the exact range of each placeholder, braces and whitespace included. */
export function* holeRanges(text: string): Generator<{ hole: Hole; start: number; end: number }> {
  for (const match of text.matchAll(HOLE)) {
    yield { hole: parseHole(match[1]!), start: match.index, end: match.index + match[0].length };
  }
}

/** Splits text into literal parts and holes. */
export function splitHoles(text: string): Part[] {
  const parts: Part[] = [];
  let last = 0;
  for (const { hole, start, end } of holeRanges(text)) {
    if (start > last) parts.push({ kind: 'text', text: text.slice(last, start) });
    parts.push({ kind: 'hole', hole });
    last = end;
  }
  if (last < text.length) parts.push({ kind: 'text', text: text.slice(last) });
  return parts;
}

/** True when the text contains at least one hole. */
export function hasHoles(text: string): boolean {
  return /\{\{[\s\S]*?\}\}/.test(text);
}

/** When the whole text is exactly one hole (ignoring surrounding spaces), returns it. */
export function wholeHole(text: string): Hole | null {
  const parts = splitHoles(text.trim());
  return parts.length === 1 && parts[0]!.kind === 'hole' ? parts[0]!.hole : null;
}

/** A lookup scope: loop variables shadow the render values. */
export type Scope = Readonly<Record<string, unknown>>;

/** Evaluates a hole against the scopes (innermost first). */
export function evaluateHole(hole: Hole, scopes: readonly Scope[]): unknown {
  if (hole.kind === 'literal') return hole.value;
  if (hole.kind === 'invalid') return undefined;
  if (hole.kind === 'condition') return hole.read(scopes);
  const [head, ...rest] = hole.segments;
  let value: unknown = undefined;
  for (const scope of scopes) {
    if (scope && Object.prototype.hasOwnProperty.call(scope, head!)) {
      value = scope[head!];
      break;
    }
  }
  for (const key of rest) {
    if (value === null || value === undefined) return undefined;
    value = property(value, key);
  }
  return value;
}

/** Converts a value to the text a hole renders as. */
export function holeText(value: unknown): string {
  if (value === null || value === undefined || typeof value === 'boolean') return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  return '';
}

/** Interpolates text: every hole becomes its text. */
export function interpolate(text: string, scopes: readonly Scope[]): string {
  if (!text.includes('{{')) return text;
  return splitHoles(text)
    .map((part) => (part.kind === 'text' ? part.text : holeText(evaluateHole(part.hole, scopes))))
    .join('');
}
