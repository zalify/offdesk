/*
 * The outline of a shape inside an svg as a person pulls its points by hand. The points are counted in the order the
 * outline gives them: for a path, each command's control points then the point it ends on, a curve's implied handle
 * written out; a polygon, polyline or line, its points. A pull moves one of them in the shape's own units, and the
 * outline is laid back on the shape's attributes after each frame (there is no CSS property for them everywhere).
 */

/** A point of an outline. `of`: -1 a point the outline goes through, -2 a quadratic curve's handle, else the end this handle belongs to. */
export interface OutlinePoint {
  x: number;
  y: number;
  of: number;
}

/** A drawing step: its letter, the points it uses, and an arc's five other numbers. */
export interface OutlineStep {
  letter: 'M' | 'L' | 'C' | 'Q' | 'A' | 'Z';
  points: number[];
  arc?: number[];
}

export interface Outline {
  points: OutlinePoint[];
  steps: OutlineStep[];
}

export const OUTLINE_ATTRIBUTES: Readonly<Record<string, readonly string[]>> = {
  path: ['d'],
  polygon: ['points'],
  polyline: ['points'],
  line: ['x1', 'y1', 'x2', 'y2'],
};

const MOST_ENDS = 40;
const MOST_POINTS = 120;
const LONGEST = 6000;
/** How many numbers each path command takes. */
const ARITY: Readonly<Record<string, number>> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };

const isSpace = (char: string): boolean => char.trim() === '';
const isDigit = (char: string | undefined): boolean => char !== undefined && char >= '0' && char <= '9';
const isCommand = (char: string): boolean => char.toLowerCase() in ARITY;
/** What an outline's numbers are written with. */
const isNumberChar = (char: string): boolean => isDigit(char) || '+-.,eE'.includes(char) || isSpace(char);

/** The end of the number written at `from` (a sign, digits with a point, an exponent), or `from` when none is. */
function numberEnd(text: string, from: number): number {
  let at = from;
  if (text[at] === '+' || text[at] === '-') at += 1;
  const digitsFrom = at;
  while (isDigit(text[at])) at += 1;
  const whole = at > digitsFrom;
  if (text[at] === '.' && isDigit(text[at + 1])) {
    at += 1;
    while (isDigit(text[at])) at += 1;
  } else if (text[at] === '.' && whole) at += 1;
  else if (!whole) return from;
  if (text[at] === 'e' || text[at] === 'E') {
    let exponent = at + 1;
    if (text[exponent] === '+' || text[exponent] === '-') exponent += 1;
    if (isDigit(text[exponent])) {
      while (isDigit(text[exponent])) exponent += 1;
      at = exponent;
    }
  }
  return at;
}

/** Every number in the text, wherever it stands. */
function numbersIn(text: string): number[] {
  const out: number[] = [];
  let at = 0;
  while (at < text.length) {
    const end = numberEnd(text, at);
    if (end > at) out.push(Number(text.slice(at, end)));
    at = Math.max(end, at + 1);
  }
  return out;
}

/** An arc's numbers, read in turn: its two flags (the 4th and 5th of each seven) may stand with no space after them. */
function arcNumbers(text: string): number[] {
  const out: number[] = [];
  let at = 0;
  for (;;) {
    let start = at;
    while (start < text.length && isSpace(text[start]!)) start += 1;
    if (text[start] === ',') start += 1;
    while (start < text.length && isSpace(text[start]!)) start += 1;
    const isFlag = out.length % 7 === 3 || out.length % 7 === 4;
    const end = isFlag ? (text[start] === '0' || text[start] === '1' ? start + 1 : start) : numberEnd(text, start);
    if (end === start) break;
    out.push(Number(text.slice(start, end)));
    at = end;
  }
  return text.slice(at).trim() === '' ? out : [...out, Number.NaN];
}

/** A key for the outline as the film wrote it, which a pull is held to. */
export function outlineKey(text: string): string {
  let key = 5381;
  for (const char of text) key = (Math.imul(key, 33) ^ char.codePointAt(0)!) >>> 0;
  return key.toString(36);
}

/** A path's commands, each with the text of its numbers. */
function pathCommands(text: string): string[] {
  const out: string[] = [];
  for (const char of text) {
    if (isCommand(char)) out.push(char);
    else if (out.length > 0) out[out.length - 1] += char;
  }
  return out;
}

function readPath(text: string): Outline | null {
  if (![...text].every((char) => isNumberChar(char) || isCommand(char)) || text.trimStart()[0]?.toLowerCase() !== 'm') return null;
  const points: OutlinePoint[] = [];
  const steps: OutlineStep[] = [];
  const add = (x: number, y: number, of: number): number => points.push({ x, y, of }) - 1;
  let x = 0;
  let y = 0;
  let at = -1;
  let first = -1;
  let handleX = 0;
  let handleY = 0;
  let previous = '';
  for (const command of pathCommands(text)) {
    const letter = command[0]!.toLowerCase();
    const relative = command[0] === letter;
    const values = letter === 'a' ? arcNumbers(command.slice(1)) : numbersIn(command.slice(1));
    const takes = ARITY[letter]!;
    if (takes === 0 ? values.length > 0 : values.length === 0 || values.length % takes !== 0) return null;
    if (letter === 'z') {
      if (first < 0) return null;
      // An outline that comes back to where it began has one point there.
      const last = steps[steps.length - 1]!;
      const end = last.points[last.points.length - 1]!;
      const start = points[first]!;
      const back = points[end]!;
      if (end !== first && end === points.length - 1 && Math.abs(back.x - start.x) < 1e-3 && Math.abs(back.y - start.y) < 1e-3) {
        points.pop();
        last.points[last.points.length - 1] = first;
        for (const point of points) if (point.of === end) point.of = first;
      }
      steps.push({ letter: 'Z', points: [] });
      at = first;
      x = start.x;
      y = start.y;
      previous = letter;
      continue;
    }
    for (let i = 0; i < values.length; i += takes) {
      const ox = relative ? x : 0;
      const oy = relative ? y : 0;
      let args = values.slice(i, i + takes);
      const kind = letter === 'm' && i > 0 ? 'l' : letter;
      if (kind === 'h') args = [args[0]!, relative ? 0 : y];
      else if (kind === 'v') args = [relative ? 0 : x, args[0]!];
      const nx = args[args.length - 2]! + ox;
      const ny = args[args.length - 1]! + oy;
      if (kind === 's') args = [(/[cs]/.test(previous) ? 2 * x - handleX : x) - ox, (/[cs]/.test(previous) ? 2 * y - handleY : y) - oy, ...args];
      if (kind === 't') args = [(/[qt]/.test(previous) ? 2 * x - handleX : x) - ox, (/[qt]/.test(previous) ? 2 * y - handleY : y) - oy, ...args];
      let to: number;
      if (kind === 'c' || kind === 's') {
        const near = add(args[0]! + ox, args[1]! + oy, at);
        handleX = args[2]! + ox;
        handleY = args[3]! + oy;
        const far = add(handleX, handleY, points.length + 1);
        to = add(nx, ny, -1);
        steps.push({ letter: 'C', points: [near, far, to] });
      } else if (kind === 'q' || kind === 't') {
        handleX = args[0]! + ox;
        handleY = args[1]! + oy;
        const handle = add(handleX, handleY, -2);
        to = add(nx, ny, -1);
        steps.push({ letter: 'Q', points: [handle, to] });
      } else if (kind === 'a') {
        to = add(nx, ny, -1);
        steps.push({ letter: 'A', points: [to], arc: args.slice(0, 5) });
      } else {
        to = add(nx, ny, -1);
        steps.push({ letter: kind === 'm' ? 'M' : 'L', points: [to] });
      }
      if (kind === 'm') first = to;
      at = to;
      x = nx;
      y = ny;
      previous = kind;
    }
  }
  return { points, steps };
}

/** The outline written in `text` (a shape's outline attributes, space-joined) for an element of `tag`; null: none that can be pulled. */
export function readOutline(text: string | null, tag: string): Outline | null {
  if (!text || text.length > LONGEST) return null;
  let outline: Outline | null;
  if (tag === 'path') outline = readPath(text);
  else {
    if (![...text].every(isNumberChar)) return null;
    const values = numbersIn(text);
    if (values.length < 4 || (tag === 'line' && values.length !== 4)) return null;
    const points: OutlinePoint[] = [];
    const steps: OutlineStep[] = [];
    for (let i = 0; i + 1 < values.length; i += 2) steps.push({ letter: 'L', points: [points.push({ x: values[i]!, y: values[i + 1]!, of: -1 }) - 1] });
    outline = { points, steps };
  }
  if (outline === null) return null;
  const ends = outline.points.filter((point) => point.of === -1).length;
  return ends >= 2 && ends <= MOST_ENDS && outline.points.length <= MOST_POINTS && outline.points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)) ? outline : null;
}

/** The outline with each pull ("index dx dy", ";" between) moved; a pull of a point it lacks is passed over. */
export function pullOutline(outline: Outline, pulls: string): Outline {
  const points = outline.points.map((point) => ({ ...point }));
  for (const pull of pulls.split(';')) {
    const [index = -1, dx = 0, dy = 0] = pull.split(' ').map(Number);
    const point = points[index];
    if (point === undefined) continue;
    point.x += dx;
    point.y += dy;
  }
  return { points, steps: outline.steps };
}

const round = (n: number): number => Math.round(n * 1e3) / 1e3;
const spot = (outline: Outline, index: number): string => `${round(outline.points[index]!.x)} ${round(outline.points[index]!.y)}`;

/** The outline as a path's d. */
export function outlineData(outline: Outline): string {
  return outline.steps.map((step) => step.letter + (step.arc ? step.arc.join(' ') + ' ' : '') + step.points.map((index) => spot(outline, index)).join(' ')).join('');
}

/** The outline as the attributes of an element of `tag`. */
export function outlineAttributes(outline: Outline, tag: string): Record<string, string> {
  if (tag === 'path') return { d: outlineData(outline) };
  if (tag === 'line') {
    const [x1 = '0', y1 = '0'] = spot(outline, 0).split(' ');
    const [x2 = '0', y2 = '0'] = spot(outline, 1).split(' ');
    return { x1, y1, x2, y2 };
  }
  return { points: outline.points.map((_, index) => spot(outline, index)).join(' ') };
}
