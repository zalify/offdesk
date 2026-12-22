/** Display words set about one word a row, told from the rows an element's words were laid in. Pure. */

/** One laid-out row of an element's words, in screen pixels. */
export interface WordRow {
  /** The element that sets the words; rows of one element are compared with each other only. */
  owner: number;
  text: string;
  size: number;
  baseline: number;
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface Stack {
  rows: number;
  text: string;
}

/** Scripts written without spaces between words. */
const UNSPACED_SCRIPTS = ['Han', 'Hiragana', 'Katakana', 'Thai', 'Lao', 'Khmer', 'Myanmar'];
const NO_SPACES = new RegExp('[' + UNSPACED_SCRIPTS.map((script) => '\\p{Script=' + script + '}').join('') + ']', 'u');

/** Words in a row; a script written without spaces never reads as a single word. */
function wordsInRow(text: string): number {
  if (NO_SPACES.test(text)) return 2;
  return text.split(' ').filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

interface Line {
  top: number;
  bottom: number;
  size: number;
  baseline: number;
  parts: WordRow[];
}

/** An element's rows gathered into lines: rows whose letters lie mostly within one line's height, whatever their size. */
function linesOf(rows: readonly WordRow[]): Line[] {
  const lines: Line[] = [];
  const largestFirst = [...rows].sort((a, b) => b.size - a.size || a.top - b.top);
  for (const row of largestFirst) {
    const tall = row.bottom - row.top;
    const home = lines.find((line) => Math.min(line.bottom, row.bottom) - Math.max(line.top, row.top) >= 0.5 * tall);
    if (home) home.parts.push(row);
    else lines.push({ top: row.top, bottom: row.bottom, size: row.size, baseline: row.baseline, parts: [row] });
  }
  return lines.sort((a, b) => a.top - b.top);
}

interface Laid {
  size: number;
  baseline: number;
  top: number;
  bottom: number;
  left: number;
  right: number;
  text: string;
  words: number;
}

function laidLine(line: Line): Laid {
  const display = line.parts.filter((part) => part.size >= 0.85 * line.size).sort((a, b) => a.left - b.left);
  return {
    size: line.size,
    baseline: line.baseline,
    top: line.top,
    bottom: line.bottom,
    left: Math.min(...display.map((part) => part.left)),
    right: Math.max(...display.map((part) => part.right)),
    text: display.map((part) => part.text).join(' '),
    words: line.parts.reduce((sum, part) => sum + wordsInRow(part.text), 0),
  };
}

/** Whether `next` carries on the run that ends with `last`: the same size, right under it, overlapping it across. */
function follows(last: Laid, next: Laid): boolean {
  if (Math.abs(next.size - last.size) > 0.15 * last.size) return false;
  const lineGap = next.baseline - last.baseline;
  if (lineGap > 1.6 * last.size) return false;
  return Math.min(next.right, last.right) - Math.max(next.left, last.left) > 0;
}

function asStack(run: readonly Laid[]): Stack | null {
  if (run.length < 3) return null;
  const twoSingles = run.some((line, i) => i > 0 && line.words === 1 && run[i - 1]?.words === 1);
  return twoSingles ? { rows: run.length, text: run.map((line) => line.text).join(' ') } : null;
}

/**
 * Display words (at least `least` px) that one element sets in three rows or more at one size, two of them one word
 * each and one over the other.
 */
export function stackedRows(rows: readonly WordRow[], least: number): Stack[] {
  const byOwner = new Map<number, WordRow[]>();
  for (const row of rows) byOwner.set(row.owner, [...(byOwner.get(row.owner) ?? []), row]);
  const stacks: Stack[] = [];
  for (const own of byOwner.values()) {
    let run: Laid[] = [];
    const close = (): void => {
      const stack = asStack(run);
      if (stack) stacks.push(stack);
      run = [];
    };
    for (const line of linesOf(own)) {
      const laid = laidLine(line);
      if (laid.size < least) {
        close();
        continue;
      }
      const last = run[run.length - 1];
      if (last && !follows(last, laid)) close();
      run.push(laid);
    }
    close();
  }
  return stacks;
}

/** At most `most` characters, ending in `…` when shortened. */
export function clip(text: string, most: number): string {
  return text.length > most ? text.slice(0, most - 1) + '…' : text;
}
