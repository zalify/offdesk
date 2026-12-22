/** Search the words of the design. A result addresses a visible occurrence, never a substring of the serialized HTML. */
import type { TemplateModel } from '@openartifactsai/dc';
import { boardsOnPage, intersects, isLockedObject, notesOnPage, type Rect, type BoardEntry, type Canvas, type CanvasNote } from '@openartifactsai/design-core';
import { excerpt } from '@openartifactsai/editor-kit';
import { boardLines, type BoardWords, type TextOrigin } from './find-source.ts';
import { searchText, substitute, wordPositions, WordLine, type Substitution } from './find-text.ts';
import { inlineRuns, markdownBlocks, noteBounds } from './notes.ts';
import { readingRows } from './prototype-screens.ts';
import type { TextChange, TextDefault } from './ops.ts';

export const FIND_LIMIT = 1000;

interface Hit {
  page: string | null;
  occurrence: number;
  text: string;
  line: number;
  at: number;
}
export type FindMatch = Hit & (
  | { kind: 'element'; board: string; tid: number; path: number[]; instance: number }
  | { kind: 'name'; board: string }
  | { kind: 'note'; note: string }
);

interface SearchScope {
  boardWords?: (file: string) => BoardWords;
  /** Similar letter forms are useful for locating text, never for changing it. */
  relaxed?: boolean;
  page?: string | null;
  screens?: boolean;
  firstPage?: string | null;
  limit?: number;
}

const fileLabel = (path: string) => path.replace(/\.dc\.html$/, '');
const nameOf = (canvas: Canvas, path: string) => canvas.boards[path]?.title || fileLabel(path);

export function noteWords(note: CanvasNote): string {
  if (note.kind === 'link') return note.href ?? '';
  return (note.kind === 'section' ? note.name : note.text) ?? '';
}

/** Match a sticky's displayed words, keeping the list markers, emphasis and link destinations out of the edit. */
function noteLines(note: CanvasNote): WordLine<null>[] {
  const text = noteWords(note);
  const raw = text.split('\n');
  const blocks = !note.kind || note.kind === 'sticky' ? markdownBlocks(text) : null;
  let offset = 0;
  return raw.map((line, i) => {
    const words = new WordLine<null>();
    const block = blocks?.[i];
    if (block) {
      const starts: number[] = [];
      const base = offset + line.length - block.text.length;
      inlineRuns(block.text, starts).forEach((run, j) => words.append(run.text, null, base + starts[j]!));
    } else words.append(line, null, offset);
    offset += line.length + 1;
    return words;
  });
}

/** Each page is read in rows. A title remains searchable while its board is still loading. */
export function findMatches(
  canvas: Canvas, template: (path: string) => TemplateModel | null, query: string, matchCase = false, scope: SearchScope = {},
): FindMatch[] {
  const needle = searchText(query);
  if (!needle) return [];
  const pages = scope.page !== undefined ? [scope.page] : canvas.pages.length ? canvas.pages.map(p => p.id) : [null];
  const out: FindMatch[] = [];
  const full = () => out.length >= (scope.limit ?? Infinity);
  if (scope.firstPage !== undefined && pages.includes(scope.firstPage)) {
    pages.splice(0, 0, ...pages.splice(pages.indexOf(scope.firstPage), 1));
  }
  for (const page of pages) {
    const items = [
      ...boardsOnPage(canvas, page).filter(path => !scope.screens || !canvas.boards[path]?.frameless).map(board => ({ board, box: canvas.boards[board]! })),
      ...(scope.screens ? [] : notesOnPage(canvas, page)).map(note => ({ note, box: noteBounds(canvas.notes[note]!) })),
    ];
    for (const item of readingRows(items, item => item.box)) {
      if (full()) return out;
      const hits = (text: string, line: number, term = needle) => wordPositions(text, term, matchCase, scope.relaxed, (scope.limit ?? Infinity) - out.length)
        .map((at, occurrence) => ({ page, at, line, occurrence, text: excerpt(text, at, term.length) }));
      if ('note' in item) {
        const id = item.note;
        let occurrence = 0;
        for (const [line, group] of noteLines(canvas.notes[id]!).entries()) {
          for (const hit of hits(group.text, line)) {
            out.push({ ...hit, kind: 'note', note: id, occurrence: occurrence++ });
            if (full()) return out;
          }
        }
        continue;
      }
      const board = item.board;
      if (!scope.screens && !item.box.frameless) {
        for (const hit of hits(searchText(nameOf(canvas, board)), 0)) {
          out.push({ ...hit, kind: 'name', board });
          if (full()) return out;
        }
      }
      const model = template(board);
      if (!model) continue;
      const seen = new Map<number, number>();
      for (const [line, group] of boardLines(model, scope.boardWords?.(board)).entries()) {
        const term = group.needle(query, needle);
        for (const hit of hits(group.text, line, term)) {
          const first = group.spans(hit.at, term.length)[0];
          if (!first) continue;
          const target = first.owner.target;
          const occurrence = seen.get(target.tid) ?? 0;
          seen.set(target.tid, occurrence + 1);
          out.push({ ...hit, kind: 'element', board, ...target, instance: first.owner.instance, occurrence });
          if (full()) return out;
        }
      }
    }
  }
  return out;
}

/** Start where the reader is looking, while keeping the reading order and match numbers stable. */
export function firstMatchFrom(matches: readonly FindMatch[], canvas: Canvas, page: string | null, viewport: Rect, screen?: string): number {
  if (!matches.length) return -1;
  if (screen) return Math.max(0, matches.findIndex(hit => hit.kind === 'element' && hit.board === screen));
  let below = -1;
  const current = page ?? canvas.pages[0]?.id ?? null;
  for (const [index, hit] of matches.entries()) {
    if (hit.page !== current) continue;
    const note = hit.kind === 'note' && canvas.notes[hit.note];
    const box = hit.kind === 'note' ? note && noteBounds(note) : canvas.boards[hit.board];
    if (!box || box.y + box.h <= viewport.y) continue;
    if (intersects(box, viewport)) return index;
    if (below === -1) below = index;
  }
  return Math.max(0, below);
}

function locate<T>(lines: WordLine<T>[], hit: FindMatch, query: string, matchCase: boolean) {
  const line = lines[hit.line];
  if (!line) return [];
  const term = line.needle(query);
  if (!wordPositions(line.text.slice(hit.at, hit.at + term.length), term, matchCase).length) return [];
  return line.spans(hit.at, term.length);
}

/** Replace names and annotation text together. Each object is checked before it is counted or changed. */
export function changeLabels(canvas: Canvas, matches: readonly FindMatch[], query: string, matchCase: boolean, replacement: string) {
  const names = new Map<string, FindMatch[]>(), notes = new Map<string, FindMatch[]>();
  for (const hit of matches) {
    if (hit.kind === 'element') continue;
    const [map, id] = hit.kind === 'name' ? [names, hit.board] : [notes, hit.note];
    if (!map.has(id)) map.set(id, []);
    map.get(id)!.push(hit);
  }
  let count = 0;
  function revise(before: string, lines: WordLine<null>[], hits: FindMatch[], label: boolean, note?: CanvasNote) {
    const changes: Substitution[] = [];
    const visible = new Map<number, Substitution[]>();
    let matched = 0;
    for (const hit of hits) {
      const pieces = locate(lines, hit, query, matchCase);
      // Never write through a formatting marker or a link destination.
      if (pieces.length !== 1) continue;
      const { from, to } = pieces[0]!;
      changes.push({ from, to, put: replacement });
      if (!visible.has(hit.line)) visible.set(hit.line, []);
      visible.get(hit.line)!.push({ from: hit.at, to: hit.at + query.length, put: replacement });
      matched++;
    }
    const raw = substitute(before, changes);
    if (!matched || !raw?.trim() || (label ? raw.trim().length > 120 : raw.length > 5000)) return;
    const next = label ? raw.replace(/[\x00-\x1f\x7f]/g, '').trim() : raw;
    if (!next || next === before) return;
    if (note && !label) {
      // Check how Markdown will render the edit. Deleting a whole link label,
      // for example, must not turn its URL into visible text.
      const expected = lines.map((line, i) => searchText(substitute(line.text, visible.get(i) ?? []) ?? ''));
      const actual = noteLines({ ...note, text: next }).map(line => searchText(line.text));
      if (!expected.some(Boolean) || expected.length !== actual.length || expected.some((line, i) => line !== actual[i])) return;
    }
    count += matched;
    return next;
  }
  const updated = { ...canvas, boards: { ...canvas.boards }, notes: { ...canvas.notes } };
  for (const [file, hits] of names) {
    const board = canvas.boards[file];
    if (!board || board.frameless || isLockedObject(board)) continue;
    const before = nameOf(canvas, file), line = new WordLine<null>();
    line.append(before, null);
    const title = revise(before, [line], hits, true);
    if (title === undefined) continue;
    const entry: BoardEntry = { ...board, title };
    if (title === fileLabel(file)) delete entry.title;
    updated.boards[file] = entry;
  }
  for (const [id, hits] of notes) {
    const note = canvas.notes[id];
    if (!note || note.kind === 'link' || isLockedObject(note)) continue;
    const text = revise(noteWords(note), noteLines(note), hits, note.kind === 'section', note);
    if (text !== undefined) updated.notes[id] = note.kind === 'section' ? { ...note, name: text } : { ...note, text };
  }
  return { canvas: count ? updated : canvas, count };
}

interface MatchedChanges {
  edits: TextChange[];
  defaults: TextDefault[];
  count: number;
}

/** Put the replacement in the first run and remove the remaining matched words without removing their elements. */
export function changeWords(
  model: TemplateModel, matches: readonly FindMatch[], query: string, matchCase: boolean, replacement: string, fields?: BoardWords,
): MatchedChanges {
  const none = (): MatchedChanges => ({ edits: [], defaults: [], count: 0 });
  if (!query) return none();
  const lines = boardLines(model, fields);
  const changes = new Map<string, { origin: TextOrigin; parts: Substitution[] }>();
  let count = 0;
  for (const hit of matches) {
    if (hit.kind !== 'element') continue;
    const spans = locate(lines, hit, query, matchCase);
    if (!spans.length || spans[0]!.owner.target.tid !== hit.tid || spans.some(p => !p.owner.writable)) continue;
    if (spans.length > 1 && spans.some(p => p.owner.field !== undefined)) continue;
    if (spans[0]!.owner.field === undefined && /\{\{|\}\}/.test(replacement)) continue;
    spans.forEach(({ owner, from, to }, i) => {
      const key = owner.field === undefined ? `t:${owner.target.tid}:${owner.child}` : `p:${owner.field}`;
      if (!changes.has(key)) changes.set(key, { origin: owner, parts: [] });
      changes.get(key)!.parts.push({ from, to, put: i ? '' : replacement });
    });
    count++;
  }
  const result = none();
  for (const { origin, parts } of changes.values()) {
    const { before, target, child, field } = origin;
    const after = substitute(before, parts);
    if (after === null) return none();
    if (after === before) continue;
    if (field !== undefined) result.defaults.push({ field, before, after });
    else {
      const delimiters = (s: string) => s.match(/\{\{|\}\}/g)?.join() ?? '';
      if (delimiters(before) !== delimiters(after)) return none();
      result.edits.push({ target, child, before, after });
    }
  }
  if (result.edits.length || result.defaults.length) result.count = count;
  return result;
}
