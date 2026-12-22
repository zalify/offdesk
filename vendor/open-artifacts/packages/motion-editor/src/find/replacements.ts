import {
  HAND_TITLES_MODULE,
  RETYPED_MODULE,
  MAX_RETYPED_LINE_CHARS,
  MAX_HAND_TITLE_LENGTH,
  normalizeRetypedText,
  parseRetypedRecord,
  recordVersion,
  parseHandTitles,
  cleanHandTitleText,
  retypeLine,
  serializeHandTitles,
  serializeRetypedRecord,
  filmModule,
  moduleDocumentPath,
  textSiteWords,
  type Film,
  type JsonObject,
  type TextScan,
} from '@openartifactsai/motion-core';
import { filmScan } from '../text/text-model.ts';
import { oneLine, type FilmMatch } from './film-find.ts';

interface TextPiece {
  visible: string;
  identifiers: string[];
}
interface AtWord {
  piece: TextPiece;
  first: number;
  last: number;
  positions: number[];
}
interface Change {
  piece: TextPiece;
  title?: string;
  edits: Map<number, number>;
  count: number;
}
export interface Replacements {
  documents: Map<string, JsonObject | null>;
  replaced: number;
  skipped: number;
}

function letters(text: string): number[] {
  const points: number[] = [];
  for (let i = 0; i < text.length; i++) if (!/\s/.test(text[i]!)) points.push(i);
  return points;
}
const joined = (text: string) => text.replace(/\s/g, '');
function partsFor(scan: TextScan | null, typed: Map<string, string>) {
  const byText = new Map<string, TextPiece>();
  for (const site of scan?.sites ?? []) {
    const visible = typed.get(site.was) ?? textSiteWords(site);
    if (!visible) continue;
    const entry = byText.get(visible) ?? { visible, identifiers: [] };
    if (!entry.identifiers.includes(site.was)) entry.identifiers.push(site.was);
    byText.set(visible, entry);
  }
  const groups = new Map<string, TextPiece[]>();
  for (const entry of byText.values()) {
    const token = joined(entry.visible);
    if (token) groups.set(token, [...(groups.get(token) ?? []), entry]);
  }
  const lengths = [...new Set(Array.from(groups.keys(), (s) => s.length))].sort((a, b) => b - a);
  const memo = new Map<string, AtWord[]>();
  // A row of text can contain several independent text nodes with layout spaces inserted between them.
  // Require a complete reading and leave a match spanning two independent nodes intact.
  return (row: string): AtWord[] => {
    const cached = memo.get(row);
    if (cached) return cached;
    const positions = letters(row),
      text = joined(row);
    const sentences = new Map<number, { next: number; piece?: TextPiece }>();
    sentences.set(text.length, { next: text.length });
    for (let i = text.length - 1; i >= 0; i--) {
      for (const size of lengths) {
        if (!sentences.has(i + size)) continue;
        const entries = groups.get(text.slice(i, i + size));
        if (!entries) continue;
        const exact = row.slice(positions[i], positions[i + size - 1]! + 1);
        const piece = entries.length === 1 ? entries[0] : entries.find((item) => item.visible === exact);
        if (piece) {
          sentences.set(i, { next: i + size, piece });
          break;
        }
      }
      if (!sentences.has(i) && sentences.has(i + 1) && !/[\p{L}\p{N}]/u.test(text[i]!)) sentences.set(i, { next: i + 1 });
    }
    const out: AtWord[] = [];
    for (let i = 0; i < text.length; ) {
      const segment = sentences.get(i);
      if (!segment) break;
      const { piece, next } = segment;
      if (piece) out.push({ piece, first: positions[i]!, last: positions[next - 1]! + 1, positions: letters(piece.visible) });
      i = next;
    }
    memo.set(row, out);
    return out;
  };
}

export function replacementPlan(film: Film, matches: readonly FilmMatch[], replacement: string): Replacements {
  const linesText = filmModule(film, RETYPED_MODULE)?.text;
  const titlesText = filmModule(film, HAND_TITLES_MODULE)?.text;
  let lines = parseRetypedRecord(linesText);
  const titles = parseHandTitles(titlesText);
  const scan = filmScan(film);
  const resolve = partsFor(scan, new Map(lines.lines.map((item) => [item.was, item.v])));
  const changes = new Map<string, Change>();
  for (const { words, start, length } of matches) {
    if (words.heard || words.locked || length <= 0 || start < 0 || start + length > words.text.length) continue;
    let first = start,
      last = first + length;
    const title = words.title;
    let piece: TextPiece;
    if (title !== undefined) {
      const target = titles.find((t) => t.id === title);
      if (!target || target.hidden || target.locked || oneLine(target.text) !== words.text) continue;
      piece = { visible: target.text, identifiers: [] };
      // Keep the original line breaks outside the replacement.
      const offsets = Array.from(target.text.matchAll(/\s+|[^\s]/g), (m) => m.index);
      first = offsets[first] ?? first;
      last = offsets[last] ?? target.text.length;
    } else {
      const segment = resolve(words.text).find((r) => r.first <= first && r.last >= last);
      if (!segment) continue;
      piece = segment.piece;
      const left = joined(words.text.slice(segment.first, first)).length;
      const right = joined(words.text.slice(segment.first, last)).length;
      if (left === right) continue;
      first = segment.positions[left]!;
      last = segment.positions[right - 1]! + 1;
      if (/\s/.test(words.text[start]!)) while (first > 0 && /\s/.test(piece.visible[first - 1]!)) first--;
      if (/\s/.test(words.text[start + length - 1]!)) while (last < piece.visible.length && /\s/.test(piece.visible[last]!)) last++;
    }
    const id = title === undefined ? 'line:' + piece.visible : 'title:' + title;
    const change = changes.get(id) ?? { piece, edits: new Map<number, number>(), count: 0, ...(title === undefined ? {} : { title }) };
    change.edits.set(first, last);
    change.count++;
    changes.set(id, change);
  }
  const documents = new Map<string, JsonObject | null>();
  let replaced = 0,
    updateTitles = false,
    updateLines = false;
  for (const { piece, title, edits, count } of changes.values()) {
    let value = piece.visible;
    for (const [start, end] of [...edits].sort(([a], [b]) => b - a)) value = value.slice(0, start) + replacement + value.slice(end);
    const limit = title === undefined ? MAX_RETYPED_LINE_CHARS : MAX_HAND_TITLE_LENGTH;
    if (!value.trim() || [...value.trim()].length > limit) continue;
    if (title !== undefined) {
      const target = titles.find((t) => t.id === title);
      const text = cleanHandTitleText(value);
      if (!target || !text || recordVersion(titlesText, 'titles') === 'later') continue;
      if (target.text !== text) {
        target.text = text;
        updateTitles = true;
      }
    } else {
      const text = normalizeRetypedText(value);
      if (!text || recordVersion(linesText, 'lines') === 'later') continue;
      let next = lines;
      let possible = true;
      for (const was of piece.identifiers) {
        const result = retypeLine(next, was, text, { scan, cut: film.cut });
        if (result.kind === 'changed') next = result.record;
        else if (result.kind !== 'same') {
          possible = false;
          break;
        }
      }
      if (!possible) continue;
      if (lines !== next) {
        lines = next;
        updateLines = true;
      }
    }
    replaced += count;
  }
  function put(name: string, text: string | null): void {
    documents.set(moduleDocumentPath(name), text === null ? null : { kind: 'json', text });
  }
  if (updateTitles) put(HAND_TITLES_MODULE, serializeHandTitles(titles));
  if (updateLines) put(RETYPED_MODULE, serializeRetypedRecord(lines));
  return { documents, replaced, skipped: matches.length - replaced };
}
