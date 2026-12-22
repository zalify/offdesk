/**
 * A doc, or one tab of it, as a plain .txt file: its words and their order, with no styles or pictures. Blocks are
 * separated by a blank line; a list item starts with its bullet, number or box; a table row is its cells with a tab
 * between; a footnote is `[n]` in the text and its note under the tab's words.
 */
import { type Block, type ExportSource, embedText, ExportNotes, footnoteAtomKey, footnoteNumbers, isAtom, isContents, isVideoMedia, type Inline, noteKeyOf, opensWithName, segmentsOf } from '@openartifactsai/docs-core';

interface TextContext {
  source: ExportSource;
  numbers: Map<number, number>;
}

/** The words of a run of text, chips as they read; a picture has none, and a video says it stood there. */
function lineOf(inline: Inline[], context: TextContext): string {
  let out = '';
  const pending: Inline[] = [];
  const flush = () => {
    if (!pending.length) return;
    out += segmentsOf(pending.splice(0), context.source, new ExportNotes()).map(segment => (segment.image ? '' : segment.text)).join('');
  };
  for (const item of inline) {
    if (isAtom(item) && item.atom === 'footnote') {
      flush();
      const number = context.numbers.get(footnoteAtomKey(item) ?? 0);
      if (number) out += `[${number}]`;
      continue;
    }
    if (isAtom(item) && item.atom === 'media' && !isVideoMedia(item.attrs)) continue;
    pending.push(item);
  }
  flush();
  return out;
}

/** A number in small roman numerals, each decimal place written on its own: 14 is x then iv. */
function roman(value: number): string {
  const places: [string, string, string][] = [['i', 'v', 'x'], ['x', 'l', 'c'], ['c', 'd', 'm']];
  const digits = String(Math.min(value, 3999)).split('').reverse().map(Number);
  return digits
    .map((digit, place) => {
      if (place > 2) return 'm'.repeat(digit);
      const [one, five, ten] = places[place]!;
      if (digit === 9) return one + ten;
      if (digit === 4) return one + five;
      return (digit >= 5 ? five : '') + one.repeat(digit % 5);
    })
    .reverse()
    .join('');
}
function letters(value: number): string {
  let rest = value;
  let out = '';
  while (rest > 0) {
    rest -= 1;
    out = String.fromCharCode(97 + (rest % 26)) + out;
    rest = Math.floor(rest / 26);
  }
  return out;
}

/** What starts an item of the list: `•`, `☐`/`☑`, or its number in the list's numbering. */
function marker(list: Block, item: Block, index: number): string {
  const kind = list.attrs?.kind;
  if (kind === 'check') return item.attrs?.checked === true ? '☑' : '☐';
  if (kind !== 'ordered') return '•';
  const start = Number(list.attrs?.start);
  const at = (Number.isInteger(start) && start > 0 ? start : 1) + index;
  switch (list.attrs?.numbering) {
    case 'a': return `${letters(at)}.`;
    case 'A': return `${letters(at).toUpperCase()}.`;
    case 'i': return `${roman(at)}.`;
    case 'I': return `${roman(at).toUpperCase()}.`;
    default: return `${at}.`;
  }
}

/** Each line of `text` after the first moved in by `indent`. */
const hang = (text: string, indent: string) => text.split('\n').map((line, index) => (index && line ? indent + line : line)).join('\n');

/** A block as its lines, or null when it has no words. */
function blockText(block: Block, context: TextContext): string | null {
  switch (block.type) {
    case 'paragraph': {
      const line = lineOf(block.inline ?? [], context);
      return line.trim() ? line : null;
    }
    case 'codeBlock': {
      if (isContents(block)) {
        const lines = context.source.anchors?.contents?.get(block.id) ?? [];
        return lines.length ? lines.map(line => `${'    '.repeat(line.indent)}${line.text}`).join('\n') : null;
      }
      const line = lineOf(block.inline ?? [], context);
      return line.trim() ? line : null;
    }
    case 'list': {
      const items = (block.children ?? []).map((item, index) => {
        const lead = marker(block, item, index);
        const body = blocksText(item.children ?? [], context, '\n');
        return `${lead} ${hang(body, ' '.repeat(lead.length + 1))}`.trimEnd();
      });
      return items.length ? items.join('\n') : null;
    }
    case 'table': {
      const rows = (block.children ?? []).map(row => (row.children ?? []).map(cell => blocksText(cell.children ?? [], context, ' ').replace(/\s*\n\s*/g, ' ')).join('\t'));
      return rows.some(row => row.trim()) ? rows.join('\n') : null;
    }
    case 'horizontalRule':
    case 'pending':
      return null;
    case 'embed':
      return embedText(block, context.source) || null;
    default: {
      const text = blocksText(block.children ?? [], context, '\n\n');
      return text ? text : null;
    }
  }
}

function blocksText(blocks: Block[], context: TextContext, between: string): string {
  return blocks
    .filter(block => noteKeyOf(block) === null)
    .map(block => blockText(block, context))
    .filter((text): text is string => text !== null)
    .join(between);
}

/** A tab's notes, in the order of their numbers: `[n] words`. */
function notesText(blocks: Block[], context: TextContext): string {
  const notes = new Map<number, string[]>();
  for (const block of blocks) {
    const key = noteKeyOf(block);
    const number = key === null ? undefined : context.numbers.get(key);
    if (!number) continue;
    const words = lineOf(block.inline ?? [], context).trim();
    if (words) notes.set(number, [...(notes.get(number) ?? []), words]);
  }
  return [...notes.entries()].sort(([a], [b]) => a - b).map(([number, lines]) => `[${number}] ${lines.join('\n')}`).join('\n');
}

/** The file's text. `source.tabs` hold the doc's own blocks, footnotes not yet drawn for print. */
export function plainTextFile(source: ExportSource): string {
  const several = source.tabs.length > 1;
  const parts = source.tabs.map(tab => {
    const context: TextContext = { source, numbers: footnoteNumbers(tab.blocks) };
    const title = several && !opensWithName(tab) ? tab.name : '';
    const body = blocksText(tab.blocks, context, '\n\n');
    const notes = notesText(tab.blocks, context);
    return [title, body, notes].filter(Boolean).join('\n\n');
  });
  const text = parts.filter(Boolean).join('\n\n\n');
  return text ? `${text}\n` : '';
}

