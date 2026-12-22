/**
 * Infer an accessible key from text and swatches on the current page.
 * Only explain a color whose meaning is unambiguous. These annotations
 * belong to the viewer and never become the board's stored words.
 */
import {
  arrowEndIds, capitalizeFirstLetter, estimateTextBlockSize, fillTone, FILL_TONES, plainTextOfMarkup,
  TEXT_LINE_HEIGHT, textStyleForSize, type BoardElement, type FillColor, type ShapeElement, type TextElement,
} from '@openartifactsai/whiteboard-core';
import { uiFormat, uiText } from '../i18n/locale.ts';
import { isVote } from './votes.ts';

type ColorItem = Extract<BoardElement, { type: 'note' | 'shape' }>;
interface Sample {
  color: string;
  label: string;
  id: string;
  explicit: boolean;
}

export interface ColorKey {
  /** Names of keys, indexed by the paint the board actually uses. */
  names: Map<string, string>;
  /** Entries with a distinct label, excluding the key itself. */
  items: Map<string, string>;
  /** Face stickers, aggregated for screen-reader navigation. */
  votes: Map<string, number>;
}

const fold = (text: string) => text.trim().toLowerCase();
const paint = (value: string) => fillTone(value) ?? fold(value);
const short = (text: string) => plainTextOfMarkup(text).replace(/\s+/gu, ' ').trim();

function neutral(tint: string): boolean {
  if (tint === 'gray' || tint === 'hollow') return true;
  if (!tint.startsWith('#')) return false;
  const components = tint.slice(1, 7).match(/../g)?.map(pair => Number.parseInt(pair, 16));
  return !!components && Math.max(...components) - Math.min(...components) < 16;
}

function paints(item: ColorItem): string[] {
  if (item.type === 'note') return [paint(item.color)];
  const parts: string[] = [];
  if (item.stroke && item.stroke !== 'ink' && !neutral(item.stroke)) parts.push('border-' + fold(item.stroke));
  if (!item.hollow) parts.push(paint(item.color));
  if (!parts.length) parts.push('hollow');
  return parts;
}

function appendToGroup<K, T>(map: Map<K, T[]>, key: K, value: T): void {
  const bucket = map.get(key);
  if (bucket) bucket.push(value);
  else map.set(key, [value]);
}

/** Abbreviations whose dot never ends a phrase. */
const ALWAYS_SHORT = /(?:^|[^\p{L}])(?:Dr|Mrs?|Ms|Prof|vs|[Ee]\.g|[Ii]\.e)$/u;
/** Abbreviations whose dot ends a phrase only before a capital (the next sentence). */
const SHORT_BEFORE_WORDS = /(?:^|[^\p{L}])(?:[Mm]ax|[Mm]in|[Aa]pprox|[Ii]ncl|[Ee]xcl|ca|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)$/u;
/** Characters that always end a phrase. */
const PHRASE_ENDS = new Set(['\n', ';', '\u00b7', '\u2022', '|', '\u3002']);

/** Where the bracketed part opening at `from` closes (one level of brackets inside, no line break or `#`), or -1. */
function bracketEnd(text: string, from: number): number {
  let depth = 0;
  for (let at = from; at < text.length; at++) {
    const char = text[at]!;
    if (char === '\n' || char === '#') return -1;
    if (char === '(') {
      depth += 1;
      if (depth > 2) return -1;
    } else if (char === ')' && --depth === 0) return at;
  }
  return -1;
}

/**
 * The first phrase of a key's words: up to a line break, `;`, `|`, a bullet,
 * a full stop or a comma before the next `name =`. A dot inside a number or
 * after a common abbreviation (Max., e.g., Jan. 5) does not end it, and a
 * bracketed part stays in it.
 */
export function firstPhrase(text: string): string {
  let at = 0;
  while (at < text.length) {
    const char = text[at]!;
    if (PHRASE_ENDS.has(char) || char === ')') break;
    if (char === '(') {
      const end = bracketEnd(text, at);
      if (end < 0) break;
      at = end + 1;
      continue;
    }
    if (char === '.') {
      const before = text.slice(0, at);
      const next = text[at + 1];
      const endsHere = next === undefined || /\s/.test(next);
      if (endsHere && !ALWAYS_SHORT.test(before) && !(SHORT_BEFORE_WORDS.test(before) && next !== '\n' && /^[^\S\n][^\p{Lu}\s]/u.test(text.slice(at + 1)))) break;
    }
    if (char === ',' && /^,[^,]{1,24}=/.test(text.slice(at))) break;
    at += 1;
  }
  return text.slice(0, at).trim();
}

/** A lone colon can be ordinary prose. An actual table fill or a second entry disambiguates it. */
function writtenKeys(elements: readonly BoardElement[], tableColors: Set<string>): Sample[] {
  const tones = new Map([['peach', 'orange'], ['grey', 'gray']]);
  for (const tone of FILL_TONES) {
    tones.set(tone, tone);
    tones.set(fold(uiText(capitalizeFirstLetter(tone))), tone);
  }
  const found: (Sample & { check?: string })[] = [];
  const evidence = new Map<string, Set<string>>();
  for (const entry of elements) {
    if (entry.type !== 'text' && entry.type !== 'container' && !(entry.type === 'shape' && entry.h <= 56)) continue;
    const text = entry.text;
    if (!text || !/(?:[:\uff1a=\uff1d]|\b(?:means|marks)\b)/i.test(text)) continue;
    const clauses = [...plainTextOfMarkup(text).matchAll(/(?:^|[\s,;|\u00b7\u2022\uff0c\u3002\u2014\u2013/(-])([\p{Letter}\p{Mark}]+)(?:\s+(?:cells?|box(?:es)?|bars?|notes?|blocks?|cards?))?[ \t\u00a0]*([:\uff1a=\uff1d]|\bmeans\b|\bmarks\b)[ \t\u00a0]*/giu)];
    for (let i = 0; i < clauses.length; i++) {
      const match = clauses[i]!;
      const color = tones.get(fold(match[1]!));
      if (!color || neutral(color)) continue;
      const rest = match.input.slice(match.index + match[0].length, clauses[i + 1]?.index);
      const label = firstPhrase(rest).replace(/[,\uff0c\u3001\s]+$/u, '').trim();
      if (!/\p{Letter}/u.test(label) || label.startsWith('#') || /[=\uff1d]/u.test(label)) continue;
      const sample = { id: entry.id, color, label, explicit: true };
      if (match[2] === ':' || match[2] === '\uff1a') {
        const check = entry.type === 'shape' ? 'shapes' : 'text-' + entry.id;
        const seen = evidence.get(check) ?? new Set<string>();
        seen.add(color);
        evidence.set(check, seen);
        found.push({ ...sample, check });
      } else found.push(sample);
    }
  }
  return found.filter(item => !item.check || tableColors.has(item.color) || (evidence.get(item.check)?.size ?? 0) > 1);
}

interface Swatch {
  shape: ShapeElement;
  color: string;
  label: string;
  end: number;
}

// Connected intervals in each row or column need only one edge per member.
// Walking every pair on each drag is costly on pages with many small shapes.
function rowsOf(samples: Swatch[], captioned: boolean): Swatch[][] {
  const rows = new Map<string, Swatch[]>();
  const columns = new Map<string, Swatch[]>();
  const edges = new Map<Swatch, Swatch[]>();
  for (const sample of samples) {
    const { x, y, h, w } = sample.shape;
    appendToGroup(rows, `${y}/${h}/${captioned ? '*' : w}`, sample);
    appendToGroup(columns, `${x}/${h}/${w}`, sample);
  }
  function connect(a: Swatch, b: Swatch): void {
    appendToGroup(edges, a, b);
    appendToGroup(edges, b, a);
  }
  for (const row of rows.values()) {
    row.sort((a, b) => a.shape.x - b.shape.x);
    let right = row[0]!;
    for (const sample of row.slice(1)) {
      if (sample.shape.x - right.end <= (captioned ? 48 : 200)) connect(right, sample);
      if (sample.end > right.end) right = sample;
    }
  }
  for (const column of columns.values()) {
    column.sort((a, b) => a.shape.y - b.shape.y);
    for (let i = 1; i < column.length; ++i) {
      const a = column[i - 1]!;
      const b = column[i]!;
      if (b.shape.y - a.shape.y <= (captioned ? a.shape.h + 48 : 96)) connect(a, b);
    }
  }
  const pending = new Set(samples);
  const clusters: Swatch[][] = [];
  for (const sample of samples) {
    if (!pending.delete(sample)) continue;
    const cluster = [sample];
    for (const member of cluster) {
      for (const other of edges.get(member) ?? []) if (pending.delete(other)) cluster.push(other);
    }
    if (cluster.length > 12) continue;
    const marks = new Set(cluster.map(item => item.shape.kind + '-' + item.color));
    if (marks.size === cluster.length) clusters.push(cluster);
  }
  return clusters;
}

function swatchKeys(items: ColorItem[], words: TextElement[], linked: Set<string>, aliases: Sample[]): Sample[] {
  const loose: Swatch[] = [];
  const tags: Swatch[] = [];
  const shapes = items.filter((item): item is ShapeElement => item.type === 'shape');
  const shapesAtHeight = new Map<number, number>();
  const labelled = new Map<string, number>();
  const signature = (s: ShapeElement) => `${s.kind}/${s.w}/${s.h}`;
  const labelAt = (shape: ShapeElement) => {
    const center = shape.y + shape.h / 2;
    const edge = shape.x + shape.w;
    return words.find(text => text.x >= edge && text.x <= edge + 24 && text.y < center &&
      text.y + textStyleForSize(text.size).px * TEXT_LINE_HEIGHT > center);
  };
  for (const shape of shapes) {
    shapesAtHeight.set(shape.h, 1 + (shapesAtHeight.get(shape.h) ?? 0));
    const color = paints(shape)[0]!;
    const edge = shape.x + shape.w;
    if (shape.text.trim()) {
      if (shape.h <= 56) tags.push({ shape, label: short(shape.text), color, end: edge });
    } else if (shape.w <= 64 && shape.h <= 40) {
      const text = labelAt(shape);
      const known = text && aliases.find(item => item.id === text.id && item.color === color);
      const label = text ? (known?.label ?? short(text.text).replace(/^[=:\uff1a]\s*/, '')) : '';
      const end = text ? text.x + estimateTextBlockSize(text.text, text.size, text.wrap).w : edge;
      if (label) labelled.set(signature(shape), 1 + (labelled.get(signature(shape)) ?? 0));
      loose.push({ shape, color, label, end });
    }
  }
  const keys: Sample[] = [];
  for (const row of rowsOf(loose, false)) {
    if (row.some(item => !item.label)) continue;
    const first = row[0]!;
    const isolated = row.length === 1;
    const symbol = (item: Swatch) => item.shape.kind === 'ellipse' || item.shape.kind === 'diamond';
    const duplicate = row.some(item => symbol(item) &&
      labelled.get(signature(item.shape)) !== row.filter(other => other.shape.kind === item.shape.kind).length);
    if (duplicate || (isolated && (symbol(first) || neutral(first.color)))) continue;
    if (isolated && shapesAtHeight.get(first.shape.h) !== labelled.get(signature(first.shape))) continue;
    for (const part of row) keys.push({ id: part.shape.id, label: part.label, color: part.color, explicit: !isolated });
  }
  // A row of labelled chips needs two colors reused on taller items, and no connectors.
  for (const row of rowsOf(tags, true)) {
    if (row.length < 2 || row.some(({ shape, label }) => linked.has(shape.id) || shape.w > 280 || [...label].length > 32)) continue;
    if (row.some(a => tags.some(b => !row.includes(b) && a.shape.kind === b.shape.kind && a.shape.h === b.shape.h))) continue;
    if (row.some(a => row.some(b => a !== b && (a.shape.y === b.shape.y
        ? Math.max(a.shape.x - b.end, b.shape.x - a.end) < 6
        : a.shape.x === b.shape.x && a.shape.w === b.shape.w && Math.abs(a.shape.y - b.shape.y) < a.shape.h + 6)))) continue;
    const reused = row.filter(tag => !neutral(tag.color) && items.some(item => item.h > tag.shape.h && paints(item).includes(tag.color)));
    if (reused.length < 2) continue;
    for (const part of row) keys.push({ id: part.shape.id, label: part.label, color: part.color, explicit: false });
  }
  return keys;
}

const cache = new WeakMap<readonly BoardElement[], ColorKey>();
const cellKey = (table: string, row: string, col: string) => JSON.stringify([table, row, col]);

export function colorKey(elements: readonly BoardElement[]): ColorKey {
  const saved = cache.get(elements);
  if (saved) return saved;
  const key: ColorKey = { names: new Map(), items: new Map(), votes: new Map() };
  const fills = new Set<string>();
  const samples = new Map<string, Sample[]>();
  const links = new Set<string>();
  const blocks: ColorItem[] = [];
  const labels: TextElement[] = [];
  for (const element of elements) {
    if (element.type === 'arrow') {
      for (const id of arrowEndIds(element)) links.add(id);
    } else if (element.type === 'shape' || element.type === 'note') blocks.push(element);
    else if (element.type === 'text' && !element.text.includes('\n') && /\p{Letter}{2}/u.test(element.text)) labels.push(element);
    else if (element.type === 'table') {
      for (const colors of Object.values(element.fills ?? {})) {
        for (const value of Object.values(colors ?? {})) if (value) fills.add(paint(value));
      }
    } else if (isVote(element)) {
      const location = element.cell;
      const target = location?.[2] ? cellKey(location[0], location[1], location[2]) : element.on?.[0];
      if (target) key.votes.set(target, 1 + (key.votes.get(target) ?? 0));
    }
  }

  const aliases = writtenKeys(elements, fills);
  for (const entry of aliases.concat(swatchKeys(blocks, labels, links, aliases))) appendToGroup(samples, entry.color, entry);
  const sources = new Set<string>();
  for (const [paint, choices] of samples) {
    const certain = choices.filter(entry => entry.explicit);
    const group = certain.length ? certain : choices;
    const label = group[0]!.label;
    if (paint === 'gray' || !label || [...label].length > 80 || group.some(candidate => fold(candidate.label) !== fold(label))) continue;
    key.names.set(paint, label);
    for (const entry of choices) if (fold(label) === fold(entry.label)) sources.add(entry.id);
  }
  if (key.names.size) {
    // A note palette commonly coexists with an unrelated shape diagram.
    const balance = new Map<string, number>();
    const targets = blocks.filter(item => !sources.has(item.id));
    for (const item of targets) {
      if (item.text.trim()) for (const tint of paints(item)) balance.set(tint, (balance.get(tint) ?? 0) + (item.type === 'note' ? 1 : -1));
    }
    for (const item of targets) {
      for (const tint of paints(item)) {
        const label = key.names.get(tint);
        if (!label) continue;
        if (item.type === 'note' && (balance.get(tint) ?? 0) <= 0) break;
        if (!fold(item.text).includes(fold(label))) key.items.set(item.id, label);
        break;
      }
    }
  }
  cache.set(elements, key);
  return key;
}

function details(label: string | undefined, votes = 0): string {
  const parts: string[] = [];
  if (label) parts.push(uiFormat`Color key: ${label}`);
  if (votes) parts.push(votes === 1 ? uiFormat`${votes} face sticker` : uiFormat`${votes} face stickers`);
  return parts.join('. ');
}

export function itemDetails(elements: readonly BoardElement[], id: string): string {
  const key = colorKey(elements);
  return details(key.items.get(id), key.votes.get(id));
}

export function cellDetails(key: ColorKey, table: string, row: string, column: string, text: string, fill?: FillColor): string {
  const label = fill && key.names.get(paint(fill));
  const votes = key.votes.get(cellKey(table, row, column));
  return details(label && !fold(text).includes(fold(label)) ? label : undefined, votes);
}
