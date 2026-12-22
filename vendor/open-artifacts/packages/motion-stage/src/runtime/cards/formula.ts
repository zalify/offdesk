export type CardVariables = Readonly<Record<string, number>>;

type Compute = (variables: CardVariables) => number;
const precedence: Record<string, number> = {
  '<': 1,
  '>': 1,
  '==': 1,
  '!=': 1,
  '<=': 1,
  '>=': 1,
  '+': 2,
  '-': 2,
  '*': 3,
  '/': 3,
  '%': 3,
  '^': 4,
};
const functions: Record<string, (...args: number[]) => number> = {
  min: Math.min,
  max: Math.max,
  abs: Math.abs,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  pow: Math.pow,
  sqrt: Math.sqrt,
  mix: (a, b, f) => a + (b - a) * f,
  clamp: (v, low = 0, high = 1) => Math.max(low, Math.min(high, v)),
};

function operation(op: string, x: number, y: number): number {
  switch (op) {
    case '+':
      return x + y;
    case '-':
      return x - y;
    case '*':
      return x * y;
    case '/':
      return x / y;
    case '%':
      return x % y;
    case '^':
      return Math.pow(x, y);
    case '<=':
      return Number(x <= y);
    case '>=':
      return Number(x >= y);
    case '<':
      return Number(x < y);
    case '>':
      return Number(x > y);
    case '==':
      return Number(x === y);
    case '!=':
      return Number(x !== y);
    default:
      return NaN;
  }
}

// Compile each short arithmetic expression once per design. No page or object access.
function formula(text: string): Compute {
  const stream = text.match(/(?:\d+\.?\d*|\.\d+)|\$?[a-zA-Z_]\w*|[!<>=]=|\S/g) ?? [];
  if (stream.length > 128) throw Error();
  let cursor = 0;
  let remaining = 64;
  function eat(token: string): boolean {
    if (stream[cursor] !== token) return false;
    cursor++;
    return true;
  }
  function primary(): Compute {
    if (--remaining < 0) throw Error();
    if (eat('(')) {
      const inner = parse(0);
      if (!eat(')')) throw Error();
      return inner;
    }
    if (eat('-')) {
      const signed = primary();
      return (vars) => -signed(vars);
    }
    const name = stream[cursor++];
    if (!name) throw Error();
    const n = Number(name);
    if (Number.isFinite(n)) return () => n;
    if (!eat('(')) {
      if (name === 'pi' || name === 'PI') return () => Math.PI;
      return (vars) => (Object.hasOwn(vars, name) ? vars[name]! : NaN);
    }
    const args = [parse(0)];
    while (eat(',')) args.push(parse(0));
    if (!eat(')')) throw Error();
    if (name === 'noise')
      return (vars) => {
        const q = Math.sin(args[0]!(vars) * 78.233 + vars.r1! * 29) * 27139.123;
        return q - Math.floor(q);
      };
    if (!Object.hasOwn(functions, name)) throw Error();
    return (vars) => functions[name]!(...args.map((get) => get(vars)));
  }
  function parse(rank: number): Compute {
    let left = primary();
    while (cursor < stream.length) {
      const op = stream[cursor]!;
      if (!Object.hasOwn(precedence, op) || precedence[op]! <= rank) break;
      cursor++;
      const a = left;
      const right = parse(precedence[op]!);
      left = (vars) => operation(op, a(vars), right(vars));
    }
    return left;
  }
  const result = parse(0);
  if (cursor !== stream.length) throw Error();
  return result;
}

export function cardCalculator(): (input: unknown, vars: CardVariables, fallback?: number) => number {
  const cache = new Map<string, Compute>();
  return (input, vars, fallback = 0) => {
    if (typeof input === 'number') return Number.isFinite(input) ? input : fallback;
    if (typeof input !== 'string' || input.length > 160) return fallback;
    let compute = cache.get(input);
    if (!compute) {
      try {
        compute = formula(input);
      } catch {
        compute = () => NaN;
      }
      cache.set(input, compute);
    }
    const value = compute(vars);
    return Number.isFinite(value) && Math.abs(value) < 1e7 ? value : fallback;
  };
}
