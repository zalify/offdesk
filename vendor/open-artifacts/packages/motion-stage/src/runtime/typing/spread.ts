/**
 * How typed words go into the text nodes that said the old ones. The nodes keep what they said where the typed text
 * still begins and ends as the old one did, so a line set word by word, or broken by hand, keeps its form; what
 * changed goes into one node.
 */

/** A unit of the typed text: the node it is in and its offset there. */
export type TypedAt = readonly [node: number, offset: number];

export interface Spread {
  /** What each node is to say. */
  data: string[];
  /** For each UTF-16 unit of the typed text, where it is; none for a space that only the gap between nodes draws. */
  at: Array<TypedAt | undefined>;
}

const NBSP = '\u00a0';
const ZERO_WIDTH = '\u200b';
const isSpace = (char: string): boolean => /\s/.test(char);
const isLowSurrogate = (text: string, index: number): boolean => /[\udc00-\udfff]/.test(text.charAt(index));

/** One character of the nodes, and the unit of the words it stands for (-1: none). */
interface Cell {
  node: number;
  char: string;
  unit: number;
}

/** The nodes' characters lined up with the units of `was`, which the nodes say but for their spaces. */
function lineUp(had: readonly string[], was: string): Cell[] {
  const cells: Cell[] = [];
  let unit = 0;
  had.forEach((said, node) => {
    for (const char of said.split('')) {
      if (isSpace(char)) {
        // A space of the nodes stands for one of the words only where the words have one there too.
        cells.push({ node, char, unit: isSpace(was.charAt(unit)) ? unit++ : -1 });
        continue;
      }
      while (isSpace(was.charAt(unit))) unit++;
      cells.push({ node, char, unit: unit++ });
    }
  });
  return cells;
}

/** How many units `was` and `text` share at their start, and then at their end. */
function shared(was: string, text: string): { head: number; tail: number } {
  const most = Math.min(was.length, text.length);
  let head = 0;
  while (head < most && was[head] === text[head]) head++;
  let tail = 0;
  while (tail < most - head && was[was.length - 1 - tail] === text[text.length - 1 - tail]) tail++;
  // Never end the shared tail inside a surrogate pair.
  if (tail > 0 && isLowSurrogate(text, text.length - tail)) tail--;
  return { head, tail };
}

/** A browser draws no space at the end of a line, two spaces in a row, or one at the start: those are kept as no-break spaces. */
function drawnChar(text: string, index: number): string {
  const char = text.charAt(index);
  if (char !== ' ') return char;
  return index === 0 || index + 1 === text.length || text.charAt(index + 1) === ' ' ? NBSP : char;
}

/** The node data that says `text` where the nodes `had` said `was`. */
export function spreadTyped(had: readonly string[], was: string, text: string): Spread {
  const cells = lineUp(had, was);
  const { head, tail } = shared(was, text);
  // Spaces after the last word stay after the words, whatever is typed.
  let end = cells.length;
  while (end > 0 && (cells[end - 1]?.unit ?? 0) < 0) end--;
  const indexFrom = (least: number): number => {
    const found = cells.findIndex((cell) => cell.unit >= least);
    return found < 0 ? end : found;
  };
  const first = indexFrom(head);
  const next = indexFrom(was.length - tail);
  // The changed part goes into the node of the unit before it when that unit ends the shared start (or nothing follows).
  const before = cells[first - 1];
  const into =
    first > 0 && head > 0 && before !== undefined && (before.unit === head - 1 || first === end)
      ? before.node
      : (cells[Math.min(first, cells.length - 1)]?.node ?? 0);
  const middle: Cell[] = [];
  for (let unit = head; unit < text.length - tail; unit++) middle.push({ node: into, char: drawnChar(text, unit), unit });
  // An empty line would not hold a caret.
  if (text === '') middle.push({ node: into, char: ZERO_WIDTH, unit: 0 });
  const shift = text.length - was.length;
  const after = cells.slice(next).map((cell) => ({ ...cell, unit: cell.unit < 0 ? -1 : cell.unit + shift }));
  const data = had.map(() => '');
  const at: Array<TypedAt | undefined> = [];
  for (const cell of [...cells.slice(0, first), ...middle, ...after]) {
    const said = data[cell.node] ?? '';
    if (cell.unit >= 0) at[cell.unit] = [cell.node, said.length];
    const lastSpace = cell.unit >= 0 && cell.unit + 1 === text.length && isSpace(cell.char);
    data[cell.node] = said + (lastSpace ? NBSP : cell.char);
  }
  return { data, at };
}
