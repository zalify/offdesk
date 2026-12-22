/**
 * Linear UnicodeMath parser for slide equations (`<span data-words="math">`).
 *
 * Parses fractions (`a/b`), superscripts (`x^2`), subscripts (`H_2`),
 * combined scripts (`x_i^2`), n-ary operators (`∑_(i=1)^n`), square/nth roots
 * (`√(x+1)`, `√(3&x)`), fenced groups (`(a+b)`, `[x]`, `{y}`, `|z|`), and
 * ordinary identifiers, numbers, and math operators into a typed AST that both
 * the MathML renderer and the OOXML (OMML) exporter consume.
 */

export type MathNode =
  | { kind: 'row'; items: MathNode[] }
  | { kind: 'id'; text: string }
  | { kind: 'num'; text: string }
  | { kind: 'op'; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'frac'; num: MathNode; den: MathNode }
  | { kind: 'sup'; base: MathNode; sup: MathNode }
  | { kind: 'sub'; base: MathNode; sub: MathNode }
  | { kind: 'subsup'; base: MathNode; sub: MathNode; sup: MathNode }
  | { kind: 'sqrt'; body: MathNode; degree?: MathNode }
  | { kind: 'nary'; op: string; sub?: MathNode; sup?: MathNode; body: MathNode }
  | { kind: 'fence'; open: string; close: string; body: MathNode }
  | { kind: 'matrix'; rows: MathNode[][] };

const NARY_OPS = new Set(['\u2211', '\u220f', '\u2210', '\u222b', '\u222c', '\u222d', '\u222e', '\u22c0', '\u22c1', '\u22c2', '\u22c3']);
const MATH_OPERATORS = new Set([
  '+', '-', '\u2212', '=', '<', '>', '\u2264', '\u2265', '\u2260', '\u2248', '\u2261', '\u00b1', '\u2213',
  '\u00d7', '\u00f7', '\u00b7', '\u22c5', '\u2192', '\u2190', '\u2194', '\u21d2', '\u21d0', '\u21d4',
  '\u2208', '\u2209', '\u2282', '\u2283', '\u2286', '\u2287', '\u222a', '\u2229', '\u221e', '\u2202', '\u2207',
  ',', ';', ':', '!', '|',
]);
const FENCE_PAIRS: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}', '\u230a': '\u230b', '\u2308': '\u2309', '\u27e8': '\u27e9' };
const CLOSE_FENCES = new Set(Object.values(FENCE_PAIRS));

const SUB_DIGITS: Readonly<Record<string, string>> = {
  '\u2080': '0', '\u2081': '1', '\u2082': '2', '\u2083': '3', '\u2084': '4',
  '\u2085': '5', '\u2086': '6', '\u2087': '7', '\u2088': '8', '\u2089': '9',
  '\u208a': '+', '\u208b': '-', '\u208c': '=', '\u208d': '(', '\u208e': ')',
};
const SUP_DIGITS: Readonly<Record<string, string>> = {
  '\u2070': '0', '\u00b9': '1', '\u00b2': '2', '\u00b3': '3', '\u2074': '4',
  '\u2075': '5', '\u2076': '6', '\u2077': '7', '\u2078': '8', '\u2079': '9',
  '\u207a': '+', '\u207b': '-', '\u207c': '=', '\u207d': '(', '\u207e': ')', '\u207f': 'n',
};

const KNOWN_FUNCTIONS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan',
  'sinh', 'cosh', 'tanh', 'log', 'ln', 'exp', 'lim', 'min', 'max', 'sup', 'inf', 'det', 'dim', 'gcd', 'mod',
]);

function rowOf(items: MathNode[]): MathNode {
  if (items.length === 1) return items[0]!;
  return { kind: 'row', items };
}

function unwrapParens(node: MathNode): MathNode {
  return node.kind === 'fence' && node.open === '(' && node.close === ')' ? node.body : node;
}

class Parser {
  private readonly chars: string[];
  private pos = 0;

  constructor(source: string) {
    this.chars = [...source];
  }

  private peek(offset = 0): string | undefined {
    return this.chars[this.pos + offset];
  }

  private next(): string | undefined {
    return this.chars[this.pos++];
  }

  private skipSpaces(): boolean {
    let skipped = false;
    while (this.pos < this.chars.length && /\s/.test(this.chars[this.pos]!)) {
      this.pos++;
      skipped = true;
    }
    return skipped;
  }

  parse(stopAt?: ReadonlySet<string>): MathNode {
    const items: MathNode[] = [];
    while (this.pos < this.chars.length) {
      const ch = this.peek()!;
      if (stopAt?.has(ch)) break;
      if (/\s/.test(ch)) {
        this.pos++;
        continue;
      }
      const term = this.parseFraction(stopAt);
      if (term) items.push(term);
      else this.pos++;
    }
    return rowOf(items);
  }

  private parseFraction(stopAt?: ReadonlySet<string>): MathNode | undefined {
    const left = this.parseScript(stopAt);
    if (!left) return undefined;
    if (this.peek() === '/') {
      this.next();
      const right = this.parseScript(stopAt);
      if (!right) return rowOf([left, { kind: 'op', text: '/' }]);
      return { kind: 'frac', num: unwrapParens(left), den: unwrapParens(right) };
    }
    return left;
  }

  private parseScript(stopAt?: ReadonlySet<string>): MathNode | undefined {
    const base = this.parseAtom(stopAt);
    if (!base) return undefined;
    if (base.kind === 'nary') return base;

    let sub: MathNode | undefined;
    let sup: MathNode | undefined;

    while (this.pos < this.chars.length) {
      const ch = this.peek()!;
      if (ch === '_' && !sub) {
        this.next();
        sub = this.parseScriptArg(stopAt);
      } else if (ch === '^' && !sup) {
        this.next();
        sup = this.parseScriptArg(stopAt);
      } else if (ch in SUB_DIGITS && !sub) {
        let digits = '';
        while (this.pos < this.chars.length && this.peek()! in SUB_DIGITS) {
          digits += SUB_DIGITS[this.next()!]!;
        }
        sub = parseUnicodeMath(digits);
      } else if (ch in SUP_DIGITS && !sup) {
        let digits = '';
        while (this.pos < this.chars.length && this.peek()! in SUP_DIGITS) {
          digits += SUP_DIGITS[this.next()!]!;
        }
        sup = parseUnicodeMath(digits);
      } else {
        break;
      }
    }

    if (sub && sup) return { kind: 'subsup', base, sub: unwrapParens(sub), sup: unwrapParens(sup) };
    if (sub) return { kind: 'sub', base, sub: unwrapParens(sub) };
    if (sup) return { kind: 'sup', base, sup: unwrapParens(sup) };
    return base;
  }

  /** Reads a script operand up to whitespace, operator, or closing fence. */
  private parseScriptArg(stopAt?: ReadonlySet<string>): MathNode {
    const ch = this.peek();
    if (!ch || stopAt?.has(ch)) return { kind: 'row', items: [] };
    if (ch in FENCE_PAIRS) return this.parseFence();
    const parts: MathNode[] = [];
    while (this.pos < this.chars.length) {
      const c = this.peek()!;
      if (/\s/.test(c) || stopAt?.has(c) || CLOSE_FENCES.has(c) || c === '/' || c === '_' || c === '^' || MATH_OPERATORS.has(c)) break;
      const atom = this.parseAtom(stopAt);
      if (!atom) break;
      parts.push(atom);
    }
    return rowOf(parts);
  }

  private parseFence(): MathNode {
    const open = this.next()!;
    const close = FENCE_PAIRS[open] ?? ')';
    const stop = new Set([close]);
    const body = this.parse(stop);
    if (this.peek() === close) this.next();
    return { kind: 'fence', open, close, body };
  }

  private parseAtom(stopAt?: ReadonlySet<string>): MathNode | undefined {
    const ch = this.peek();
    if (!ch || stopAt?.has(ch)) return undefined;

    if (ch in FENCE_PAIRS) return this.parseFence();

    // Square or nth root: √(x), √(3&x), √x
    if (ch === '\u221a' || ch === '\u221b' || ch === '\u221c') {
      this.next();
      const fixedDegree = ch === '\u221b' ? '3' : ch === '\u221c' ? '4' : undefined;
      if (this.peek() === '(') {
        this.next();
        const first = this.parse(new Set(['&', ')']));
        if (this.peek() === '&') {
          this.next();
          const body = this.parse(new Set([')']));
          if (this.peek() === ')') this.next();
          return { kind: 'sqrt', degree: first, body };
        }
        if (this.peek() === ')') this.next();
        return fixedDegree
          ? { kind: 'sqrt', degree: { kind: 'num', text: fixedDegree }, body: first }
          : { kind: 'sqrt', body: first };
      }
      const body = this.parseScriptArg(stopAt);
      return fixedDegree
        ? { kind: 'sqrt', degree: { kind: 'num', text: fixedDegree }, body }
        : { kind: 'sqrt', body };
    }

    // N-ary operator: ∑_(i=1)^n x_i
    if (NARY_OPS.has(ch)) {
      const op = this.next()!;
      let sub: MathNode | undefined;
      let sup: MathNode | undefined;
      while (this.pos < this.chars.length) {
        if (this.peek() === '_' && !sub) {
          this.next();
          sub = unwrapParens(this.parseScriptArg(stopAt));
        } else if (this.peek() === '^' && !sup) {
          this.next();
          sup = unwrapParens(this.parseScriptArg(stopAt));
        } else {
          break;
        }
      }
      this.skipSpaces();
      const body = this.parseFraction(stopAt) ?? { kind: 'row', items: [] };
      return { kind: 'nary', op, ...(sub ? { sub } : {}), ...(sup ? { sup } : {}), body };
    }

    // Matrix: ■(a&b@c&d)
    if (ch === '\u25a0' && this.peek(1) === '(') {
      this.next();
      this.next();
      const rows: MathNode[][] = [];
      let row: MathNode[] = [];
      while (this.pos < this.chars.length && this.peek() !== ')') {
        const cell = this.parse(new Set(['&', '@', ')']));
        row.push(cell);
        const sep = this.peek();
        if (sep === '&') {
          this.next();
        } else if (sep === '@') {
          this.next();
          rows.push(row);
          row = [];
        } else {
          break;
        }
      }
      if (row.length > 0) rows.push(row);
      if (this.peek() === ')') this.next();
      return { kind: 'matrix', rows };
    }

    // Quoted literal text
    if (ch === '"') {
      this.next();
      let text = '';
      while (this.pos < this.chars.length && this.peek() !== '"') text += this.next()!;
      if (this.peek() === '"') this.next();
      return { kind: 'text', text };
    }

    // Number literal
    if (/[0-9]/.test(ch)) {
      let num = '';
      while (this.pos < this.chars.length && /[0-9.]/.test(this.peek()!)) {
        if (this.peek() === '.' && !/[0-9]/.test(this.peek(1) ?? '')) break;
        num += this.next()!;
      }
      return { kind: 'num', text: num };
    }

    // Operator
    if (MATH_OPERATORS.has(ch)) {
      return { kind: 'op', text: this.next()! };
    }

    // Known function names (sin, cos, log, lim, …) stay upright; other letters are individual math identifiers.
    if (/[A-Za-z]/.test(ch)) {
      let end = this.pos;
      while (end < this.chars.length && /[A-Za-z]/.test(this.chars[end]!)) end++;
      const word = this.chars.slice(this.pos, end).join('');
      if (KNOWN_FUNCTIONS.has(word)) {
        this.pos = end;
        return { kind: 'text', text: word };
      }
      return { kind: 'id', text: this.next()! };
    }

    // Greek or other letter
    if (/\p{L}/u.test(ch)) {
      return { kind: 'id', text: this.next()! };
    }

    return { kind: 'op', text: this.next()! };
  }
}

/** Parses a UnicodeMath linear expression into a structured math AST. */
export function parseUnicodeMath(source: string): MathNode {
  return new Parser(source.trim()).parse();
}

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Renders a parsed {@link MathNode} to MathML markup (safe for browser rendering inside `<math>`). */
export function mathNodeToMathMl(node: MathNode): string {
  switch (node.kind) {
    case 'row':
      return node.items.length === 0 ? '' : `<mrow>${node.items.map(mathNodeToMathMl).join('')}</mrow>`;
    case 'id':
      return `<mi>${escapeXml(node.text)}</mi>`;
    case 'num':
      return `<mn>${escapeXml(node.text)}</mn>`;
    case 'op':
      return `<mo>${escapeXml(node.text === '-' ? '\u2212' : node.text)}</mo>`;
    case 'text':
      return `<mtext>${escapeXml(node.text)}</mtext>`;
    case 'frac':
      return `<mfrac>${mathNodeToMathMl(node.num)}${mathNodeToMathMl(node.den)}</mfrac>`;
    case 'sup':
      return `<msup>${mathNodeToMathMl(node.base)}${mathNodeToMathMl(node.sup)}</msup>`;
    case 'sub':
      return `<msub>${mathNodeToMathMl(node.base)}${mathNodeToMathMl(node.sub)}</msub>`;
    case 'subsup':
      return `<msubsup>${mathNodeToMathMl(node.base)}${mathNodeToMathMl(node.sub)}${mathNodeToMathMl(node.sup)}</msubsup>`;
    case 'sqrt':
      return node.degree
        ? `<mroot>${mathNodeToMathMl(node.body)}${mathNodeToMathMl(node.degree)}</mroot>`
        : `<msqrt>${mathNodeToMathMl(node.body)}</msqrt>`;
    case 'nary': {
      const op = `<mo largeop="true" movablelimits="true">${escapeXml(node.op)}</mo>`;
      const head =
        node.sub && node.sup
          ? `<munderover>${op}${mathNodeToMathMl(node.sub)}${mathNodeToMathMl(node.sup)}</munderover>`
          : node.sub
            ? `<munder>${op}${mathNodeToMathMl(node.sub)}</munder>`
            : node.sup
              ? `<mover>${op}${mathNodeToMathMl(node.sup)}</mover>`
              : op;
      return `<mrow>${head}${mathNodeToMathMl(node.body)}</mrow>`;
    }
    case 'fence':
      return `<mrow><mo stretchy="true">${escapeXml(node.open)}</mo>${mathNodeToMathMl(node.body)}<mo stretchy="true">${escapeXml(node.close)}</mo></mrow>`;
    case 'matrix':
      return `<mtable>${node.rows.map((r) => `<mtr>${r.map((c) => `<mtd>${mathNodeToMathMl(c)}</mtd>`).join('')}</mtr>`).join('')}</mtable>`;
  }
}

/** Converts a UnicodeMath expression directly to an inline `<math>` HTML string. */
export function unicodeMathToMathMl(source: string): string {
  return `<math xmlns="http://www.w3.org/1998/Math/MathML" display="inline">${mathNodeToMathMl(parseUnicodeMath(source))}</math>`;
}
