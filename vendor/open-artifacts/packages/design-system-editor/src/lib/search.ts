/** Index the rendered words. Markdown syntax, link destinations and comments are not search results. */
import { inlineText, parseMarkdown, type Block } from './markdown.ts';
import type { Focus, SectionId } from '../state/view.ts';

export interface Passage {
  label: string;
  heading?: number;
  lines: string[];
}

function linesFor(block: Block): string[] {
  switch (block.kind) {
    case 'heading':
    case 'paragraph':
      return [inlineText(block.children)];
    case 'code':
      return block.text.split('\n');
    case 'quote':
      return block.blocks.flatMap(linesFor);
    case 'list':
      return block.items.flatMap((item) => [inlineText(item.children), ...(item.sub ? linesFor(item.sub) : [])]);
    case 'table':
      return [block.head, ...block.rows].flatMap((row) => row.map(inlineText));
    case 'rule':
      return [];
  }
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
const fold = (text: string): string => text.toLowerCase().replaceAll(',', '.');

export function passages(source: string, fallback: string, byHeading: boolean): Passage[] {
  const groups: Passage[] = [];
  let heading = -1;
  for (const block of parseMarkdown(source)) {
    if (block.kind === 'heading') heading++;
    const lines = linesFor(block).map(oneLine).filter((line) => /[\p{N}\p{L}]/u.test(line));
    if (!lines.length) continue;
    if (byHeading && block.kind === 'heading') groups.push({ label: lines[0]!, heading, lines: [] });
    else if (!groups.length) groups.push({ label: fallback, lines: [] });
    groups.at(-1)!.lines.push(...lines);
  }
  return groups;
}

export interface Destination {
  section: SectionId;
  label: string;
  detail: string;
  anchor: string;
  focus: Focus | null;
  terms?: string[];
  lines?: string[];
  /** The position of this heading within the document, including repeated headings. */
  heading?: number;
}

export interface TextLocation {
  line: string;
  heading?: number;
}

interface Match {
  item: Destination;
  score: number;
  location?: TextLocation;
  excerpt?: string;
}

interface SearchResults {
  rows: Match[];
  preferred: number;
  omitted: number;
}

/** Leave a little context on the left when the match is at the end of a long paragraph. */
function preview(line: string, terms: string[]): string {
  const word = terms.find((part) => fold(line).includes(part));
  if (!word) return line;
  const start = fold(line).indexOf(word);
  if (start <= 12) return line;
  const prefix = line.slice(start - 12, start).replace(/^\S*\s?/, '');
  return '\u2026' + prefix + line.slice(start);
}

function match(item: Destination, terms: string[]): Match | undefined {
  const title = fold(item.label);
  const rest = item.terms?.map(fold) ?? [];
  const needsBody = terms.filter((word) => !title.includes(word));
  if (!needsBody.every((word) => rest.some((key) => key.includes(word)))) {
    const line = item.lines?.find((text) => needsBody.every((word) => fold(text).includes(word)));
    if (!line) return;
    return { item, score: 4, location: { line, heading: item.heading }, excerpt: preview(line, needsBody) };
  }
  const phrase = terms.join(' ');
  const score = needsBody.length ? 3 : title === phrase ? 0 : title.startsWith(phrase) ? 1 : 2;
  const line = item.lines?.[0];
  return { item, score, location: line ? { line, heading: item.heading } : undefined };
}

/** Preserve page order within each group. Enter picks the best name, even in a later group. */
export function findDestinations(index: readonly Destination[], query: string): SearchResults {
  const terms = fold(oneLine(query)).split(' ').filter(Boolean);
  const rows: Match[] = [];
  let omitted = 0;
  let preferred = 0;
  if (terms.length) {
    const matches: Match[] = [];
    for (const item of index) {
      const result = match(item, terms);
      if (result) matches.push(result);
    }
    for (const files of [false, true]) {
      const candidates = matches.filter(({ item }) => (item.section === 'files') === files);
      const byItem = candidates.filter(({ item }) => item.focus !== null);
      const shown = new Set(byItem.sort((a, b) => a.score - b.score).slice(0, files ? 20 : 100));
      omitted += byItem.length - shown.size;
      const sections = new Map<SectionId, Match[]>();
      for (const hit of candidates) {
        if (hit.item.focus && !shown.has(hit)) continue;
        const section = hit.item.section;
        if (!sections.has(section)) sections.set(section, []);
        sections.get(section)!.push(hit);
      }
      for (const group of sections.values()) {
        rows.push(...group.filter((hit) => hit.score < 3), ...group.filter((hit) => hit.score >= 3));
      }
    }
    for (const [i, hit] of rows.entries()) {
      const best = rows[preferred]!;
      if (hit.item.section === 'files' && best.item.section !== 'files') break;
      if (hit.score < best.score) preferred = i;
    }
  }
  return { rows, preferred, omitted };
}

/** Find the smallest rendered block at this location, also in a read-only document. */
export function findPassage(root: HTMLElement, location: TextLocation): HTMLElement {
  let heading = -1;
  let fallback: HTMLElement | undefined;
  const nodes = root.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6,p,li,td,th,pre');
  for (const node of nodes) {
    if (/^H[1-6]$/.test(node.tagName)) heading++;
    const text = oneLine((node instanceof HTMLElement && node.querySelector('br') ? node.innerText : node.textContent) ?? '');
    if (!text.includes(location.line)) continue;
    if (location.heading === undefined || location.heading === heading) {
      if (text === location.line || !node.querySelector('p,li')) return node;
    }
    fallback ??= node;
  }
  return fallback ?? root;
}
