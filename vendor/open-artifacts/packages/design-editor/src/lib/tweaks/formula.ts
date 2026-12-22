/**
 * The small formula language of element tweaks. A tweak's styles and drawings
 * are text with `{…}` formulas in them; each formula is worked out from the
 * tweak's controls, its own variables and the element's measured boxes.
 *
 * It is deliberately small and bounded: numbers, `'text'`, `#rrggbb` colors,
 * names, arithmetic, comparisons, `&& || !`, `?:` and a fixed set of
 * functions. Every formula is limited in length, and a budget shared by one
 * piece of work stops anything from running long.
 */

export type FormulaValue = number | string | boolean;

/** A child's box in the element, `[x, y, width, height]` in element pixels. */
export type KidBox = readonly [number, number, number, number];

/** What a formula can read. */
export interface FormulaScope {
  values: Readonly<Record<string, FormulaValue>>;
  kids: readonly KidBox[];
}

/** How much work is left: formulas take from it as they are read. */
export interface Budget {
  left: number;
}

export class FormulaError extends Error {
  override name = 'FormulaError';
}

/** Longest formula, in tokens. */
const MAX_TOKENS = 200;
/** Longest text a formula makes. */
const MAX_TEXT = 400;
/** Longest result of filling one template. */
const MAX_FILLED = 1200;

/** A budget for one piece of work. */
export const budget = (left: number): Budget => ({ left });

type Token = { kind: 'num'; value: number } | { kind: 'str'; value: string } | { kind: 'color'; value: string } | { kind: 'name'; value: string } | { kind: 'op'; value: string };

const OPERATORS = ['&&', '||', '==', '!=', '<=', '>=', '-', '+', '*', '/', '%', '<', '>', '!', '?', ':', '(', ')', ','];

function tokenize(text: string, work: Budget): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  while (at < text.length) {
    const char = text[at]!;
    if (/\s/.test(char)) {
      at++;
      continue;
    }
    const rest = text.slice(at);
    let match: RegExpExecArray | null;
    if ((match = /^\d*\.?\d+/.exec(rest))) {
      tokens.push({ kind: 'num', value: Number(match[0]) });
    } else if (char === "'") {
      const close = text.indexOf("'", at + 1);
      if (close < 0) throw new FormulaError('Unclosed text.');
      tokens.push({ kind: 'str', value: text.slice(at + 1, close).slice(0, MAX_TEXT) });
      at = close + 1;
      continue;
    } else if ((match = /^#[0-9a-f]{6}(?![\w])/i.exec(rest))) {
      tokens.push({ kind: 'color', value: match[0].toLowerCase() });
    } else if ((match = /^[a-z_]\w*/i.exec(rest))) {
      tokens.push({ kind: 'name', value: match[0] });
    } else {
      const op = OPERATORS.find((candidate) => rest.startsWith(candidate));
      if (!op) throw new FormulaError(`Unexpected “${char}”.`);
      tokens.push({ kind: 'op', value: op });
      at += op.length;
      if (tokens.length > MAX_TOKENS) throw new FormulaError('Formula too long.');
      continue;
    }
    at += match[0].length;
    if (tokens.length > MAX_TOKENS) throw new FormulaError('Formula too long.');
  }
  work.left -= tokens.length;
  if (work.left < 0) throw new FormulaError('Too much work.');
  return tokens;
}

type Node =
  | { kind: 'lit'; value: FormulaValue }
  | { kind: 'name'; name: string }
  | { kind: 'call'; name: string; args: Node[] }
  | { kind: 'not' | 'neg'; arg: Node }
  | { kind: 'bin'; op: string; left: Node; right: Node }
  | { kind: 'if'; test: Node; yes: Node; no: Node };

/** Binding strength of the two-sided operators, loosest first. */
const STRENGTH: Record<string, number> = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };

function parse(tokens: Token[]): Node {
  let at = 0;
  const peek = (): Token | undefined => tokens[at];
  const isOp = (value: string): boolean => peek()?.kind === 'op' && peek()!.value === value;
  const expect = (value: string): void => {
    if (!isOp(value)) throw new FormulaError(`Expected “${value}”.`);
    at++;
  };
  const whole = (): Node => {
    const test = binary(1);
    if (!isOp('?')) return test;
    at++;
    const yes = whole();
    expect(':');
    return { kind: 'if', test, yes, no: whole() };
  };
  const binary = (least: number): Node => {
    let left = unary();
    for (;;) {
      const token = peek();
      if (token?.kind !== 'op') return left;
      const strength = STRENGTH[token.value];
      if (strength === undefined || strength < least) return left;
      at++;
      left = { kind: 'bin', op: token.value, left, right: binary(strength + 1) };
    }
  };
  const unary = (): Node => {
    if (isOp('-')) {
      at++;
      return { kind: 'neg', arg: unary() };
    }
    if (isOp('!')) {
      at++;
      return { kind: 'not', arg: unary() };
    }
    return atom();
  };
  const atom = (): Node => {
    const token = tokens[at++];
    if (!token) throw new FormulaError('Formula ends too soon.');
    if (token.kind === 'num' || token.kind === 'str' || token.kind === 'color') return { kind: 'lit', value: token.value };
    if (token.kind === 'name') {
      if (!isOp('(')) return { kind: 'name', name: token.value };
      at++;
      const args: Node[] = [whole()];
      while (isOp(',')) {
        at++;
        args.push(whole());
      }
      expect(')');
      return { kind: 'call', name: token.value, args };
    }
    if (token.value === '(') {
      const inner = whole();
      expect(')');
      return inner;
    }
    throw new FormulaError(`Unexpected “${token.value}”.`);
  };
  const node = whole();
  if (at < tokens.length) throw new FormulaError('Extra text after the formula.');
  return node;
}

/** A value as text: numbers to three decimals, anything not finite as 0. */
export function formatValue(value: FormulaValue): string {
  if (typeof value === 'number') return Number.isFinite(value) ? String(Math.round(value * 1000) / 1000) : '0';
  return String(value);
}

const asNumber = (value: FormulaValue): number => (typeof value === 'number' ? value : typeof value === 'boolean' ? Number(value) : Number(value));

/** Whether `text` is `count` hexadecimal digits. */
export function isHexDigits(text: string, count: number): boolean {
  return text.length === count && [...text.toLowerCase()].every((digit) => '0123456789abcdef'.includes(digit));
}

/** Whether a value is a color as tweaks write one: `#` and six hexadecimal digits. */
export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('#') && isHexDigits(value.slice(1), 6);
}

const rgbOf = (color: FormulaValue): [number, number, number] => {
  const text = String(color);
  if (!isHexColor(text)) throw new FormulaError('Not a color.');
  return [0, 2, 4].map((at) => parseInt(text.slice(1 + at, 3 + at), 16)) as [number, number, number];
};
const hex = (rgb: readonly number[]): string => '#' + rgb.map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');

const FUNCTIONS: Record<string, (args: FormulaValue[], scope: FormulaScope) => FormulaValue> = {
  sin: ([a]) => Math.sin(asNumber(a!)),
  cos: ([a]) => Math.cos(asNumber(a!)),
  abs: ([a]) => Math.abs(asNumber(a!)),
  min: (args) => Math.min(...args.map(asNumber)),
  max: (args) => Math.max(...args.map(asNumber)),
  round: ([a]) => Math.round(asNumber(a!)),
  floor: ([a]) => Math.floor(asNumber(a!)),
  pow: ([a, b]) => Math.pow(asNumber(a!), asNumber(b ?? 1)),
  sqrt: ([a]) => Math.sqrt(asNumber(a!)),
  clamp: ([x, low, high]) => Math.min(asNumber(high ?? Infinity), Math.max(asNumber(low ?? -Infinity), asNumber(x!))),
  // The same numbers give the same pick: a tweak looks the same every time it is drawn.
  rand: ([a, b]) => {
    const wave = Math.sin(asNumber(a!) * 127.1 + asNumber(b ?? 0) * 311.7 + 17.3) * 43758.5453;
    return wave - Math.floor(wave);
  },
  mix: ([a, b, t]) => {
    const amount = asNumber(t ?? 0.5);
    if (typeof a === 'string') {
      const from = rgbOf(a);
      const to = rgbOf(b!);
      return hex(from.map((n, index) => n + (to[index]! - n) * amount));
    }
    return asNumber(a!) + (asNumber(b!) - asNumber(a!)) * amount;
  },
  alpha: ([color, a]) => {
    const [r, g, b] = rgbOf(color!);
    return `rgba(${r}, ${g}, ${b}, ${formatValue(Math.max(0, Math.min(1, asNumber(a ?? 1))))})`;
  },
  readable: ([color]) => {
    const [r, g, b] = rgbOf(color!);
    return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#141413' : '#ffffff';
  },
  x: ([k], scope) => scope.kids[Math.round(asNumber(k!))]?.[0] ?? 0,
  y: ([k], scope) => scope.kids[Math.round(asNumber(k!))]?.[1] ?? 0,
  w: ([k], scope) => scope.kids[Math.round(asNumber(k!))]?.[2] ?? 0,
  h: ([k], scope) => scope.kids[Math.round(asNumber(k!))]?.[3] ?? 0,
};

/** The names of the functions formulas can call. */
export const FORMULA_FUNCTIONS: readonly string[] = Object.keys(FUNCTIONS);

function run(node: Node, scope: FormulaScope): FormulaValue {
  switch (node.kind) {
    case 'lit':
      return node.value;
    case 'name': {
      if (node.name === 'PI') return Math.PI;
      if (Object.hasOwn(scope.values, node.name)) return scope.values[node.name]!;
      throw new FormulaError(`Unknown name “${node.name}”.`);
    }
    case 'call': {
      const fn = Object.hasOwn(FUNCTIONS, node.name) ? FUNCTIONS[node.name] : undefined;
      if (!fn) throw new FormulaError(`Unknown function “${node.name}”.`);
      return fn(node.args.map((arg) => run(arg, scope)), scope);
    }
    case 'neg':
      return -asNumber(run(node.arg, scope));
    case 'not':
      return !run(node.arg, scope);
    case 'if':
      return run(node.test, scope) ? run(node.yes, scope) : run(node.no, scope);
    case 'bin': {
      if (node.op === '||') return run(node.left, scope) || run(node.right, scope);
      if (node.op === '&&') return run(node.left, scope) && run(node.right, scope);
      const left = run(node.left, scope);
      const right = run(node.right, scope);
      switch (node.op) {
        case '==':
          return formatValue(left) === formatValue(right);
        case '!=':
          return formatValue(left) !== formatValue(right);
        case '+':
          return typeof left === 'string' || typeof right === 'string' ? (formatValue(left) + formatValue(right)).slice(0, MAX_TEXT) : asNumber(left) + asNumber(right);
        case '-':
          return asNumber(left) - asNumber(right);
        case '*':
          return asNumber(left) * asNumber(right);
        case '/':
          return asNumber(left) / asNumber(right);
        case '%':
          return asNumber(left) % asNumber(right);
        case '<':
          return asNumber(left) < asNumber(right);
        case '>':
          return asNumber(left) > asNumber(right);
        case '<=':
          return asNumber(left) <= asNumber(right);
        case '>=':
          return asNumber(left) >= asNumber(right);
      }
    }
  }
  throw new FormulaError('Unreadable formula.');
}

/** Parsed formulas by text: the same formula is read once. */
const parsed = new Map<string, Node>();

/** Works out one formula. Throws a {@link FormulaError} when it can't. */
export function evaluate(text: string, scope: FormulaScope, work: Budget): FormulaValue {
  const tokens = tokenize(text, work);
  let node = parsed.get(text);
  if (!node) {
    node = parse(tokens);
    if (parsed.size > 2000) parsed.clear();
    parsed.set(text, node);
  }
  return run(node, scope);
}

/**
 * Fills each `{formula}` of a template with its value. Past a set length the
 * rest is filled with `;`, which no style or drawing accepts.
 */
export function fill(template: string, scope: FormulaScope, work: Budget): string {
  let length = 0;
  return template.replace(/\{([^{}]*)\}/g, (_whole, formula: string) => {
    const text = length > MAX_FILLED ? ';' : formatValue(evaluate(formula, scope, work));
    length += text.length;
    return length > MAX_FILLED ? ';' : text;
  });
}
