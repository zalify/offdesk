/** Search and edit at the same UTF-16 offsets in the source model and on stage. */
import { chartTextStrings, mapChartStrings } from './charts/model.ts';
import { mapRuns, runGroups, updateNodeAt } from './edit.ts';
import { nodeAt, pathKey, walkNodes, type NodePath } from './ids.ts';
import { LIMITS } from './limits.ts';
import { isLocked } from './locks.ts';
import { runsText, type Run, type Slide } from './model.ts';
import { displayedNotes, replaceNoteWords } from './notes.ts';
import { countMarks, normalizeRuns, runsLength } from './text.ts';

export interface SearchOptions {
  matchCase?: boolean;
  replacing?: boolean;
  notes?: boolean;
}

/** Build one search character for one UTF-16 code unit. Expanding a ligature or
 * separating a voiced kana would move a later match into the wrong run. */
function findCharacter(char: string, next: number): string {
  const code = char.charCodeAt(0);
  if (code < 0xc0 || next === 0xff9e || next === 0xff9f) return char;
  const widthVariant = code >= 0xff01 && code <= 0xff9d;
  const kana = code >= 0x30a1 && code <= 0x30f6;
  const accented = code <= 0x24f || (code >= 0x386 && code <= 0x3ce)
    || (code >= 0x1e00 && code < 0x2000) || char === '\u0401' || char === '\u0451';
  if (!widthVariant && !kana && !accented) return char;
  const decomposed = kana ? char : char.normalize('NFKD');
  const base = accented ? decomposed.replace(/\p{M}/gu, '') : decomposed;
  if (base.length !== 1 || base === ' ') return char;
  const point = base.charCodeAt(0);
  // Hiragana and katakana share the same order, 96 positions apart.
  return point >= 0x30a1 && point <= 0x30f6 ? String.fromCharCode(point - 96) : base;
}

function comparable(value: string, options: SearchOptions): string {
  if (!/[^\x00-\x7f]/.test(value)) return options.matchCase ? value : value.toLowerCase();
  let result = '';
  for (let i = 0; i < value.length; i++) {
    const raw = value[i]!;
    if (raw === '\u00a0' || raw === '\u202f' || raw === '\u2007') {
      result += ' ';
    } else if (options.matchCase) {
      result += raw;
    } else {
      const char = options.replacing ? raw : findCharacter(raw, value.charCodeAt(i + 1));
      switch (char) {
        case '\u2018': case '\u2019': result += "'"; break;
        case '\u201c': case '\u201d': result += '"'; break;
        case '\u03c2': result += '\u03c3'; break;
        default: {
          const lowered = char.toLowerCase();
          result += lowered.length === 1 ? lowered : char;
        }
      }
    }
  }
  return result;
}

export function searchOffsets(query: string, options: SearchOptions = {}): (text: string) => number[] {
  const wanted = comparable(query, options);
  if (!wanted || /[\r\n]/.test(wanted)) return () => [];
  return (text) => {
    const source = comparable(text, options);
    const hits: number[] = [];
    for (let pos = source.indexOf(wanted); pos !== -1; pos = source.indexOf(wanted, pos + wanted.length)) hits.push(pos);
    return hits;
  };
}

export interface SlideMatch {
  slideId: string;
  /** The empty path addresses the notes. */
  path: NodePath;
  group: number;
  start: number;
  end: number;
  occurrence: number;
}

export function searchSlide(slide: Slide, query: string, options: SearchOptions = {}): SlideMatch[] {
  if (!query) return [];
  const locate = searchOffsets(query, options);
  const result: SlideMatch[] = [];
  const inspect = (path: NodePath, groups: Run[][]): void => {
    let occurrence = 0;
    groups.forEach((runs, group) => {
      for (const start of locate(runsText(runs))) {
        result.push({ slideId: slide.id, path, group, start, end: start + query.length, occurrence: occurrence++ });
      }
    });
  };
  walkNodes(slide, (node, path) => {
    if (node.kind === 'chart') {
      inspect(path, chartTextStrings(node.chart).map((text) => [{ text }]));
    } else if (node.kind !== 'box') {
      inspect(path, runGroups(node));
    }
  });
  if (options.notes && slide.notes) inspect([], [[{ text: displayedNotes(slide.notes).text }]]);
  return result;
}

/** Process a sorted, non-overlapping selection once. A match inherits the marks of its first letter. */
function rewrite(runs: Run[], hits: SlideMatch[], value: string, limit: number): Run[] | null {
  const size = runsLength(runs);
  const removed = hits.reduce((total, hit) => total + hit.end - hit.start, 0);
  if (size - removed + value.length * hits.length > limit) return null;

  // Consume the gaps and the matches in turn. Even when the same character
  // occurs thousands of times, advance through the styled text only once.
  const out: Run[] = [];
  let position = 0;
  let index = 0;
  let offset = 0;
  const advance = (to: number, copy: boolean): void => {
    while (position < to && index < runs.length) {
      const { text, marks } = runs[index]!;
      const next = Math.min(text.length, offset + to - position);
      if (copy && next > offset) out.push({ text: text.slice(offset, next), marks });
      position += next - offset;
      offset = next;
      if (offset === text.length) {
        index++;
        offset = 0;
      }
    }
  };
  for (const match of hits) {
    advance(match.start, true);
    while (index < runs.length && !runs[index]!.text) index++;
    if (value) out.push({ text: value, marks: runs[index]?.marks });
    advance(match.end, false);
  }
  advance(size, true);
  return normalizeRuns(out);
}

/** Re-check the selected occurrence on the current slide. Never truncate the surrounding text. */
export function replaceOnSlide(slide: Slide, query: string, value: string, options: SearchOptions, only?: SlideMatch) {
  const matches = searchSlide(slide, query, { ...options, replacing: true });
  const byElement = new Map<string, SlideMatch[]>();
  for (const match of matches) {
    const key = pathKey(match.path);
    if (only && (only.slideId !== slide.id || pathKey(only.path) !== key || only.group !== match.group || only.start !== match.start)) continue;
    const list = byElement.get(key);
    if (list) list.push(match);
    else byElement.set(key, [match]);
  }
  let changed = 0;
  let locked = 0;
  let tooLong = 0;
  for (const hits of byElement.values()) {
    const path = hits[0]!.path;
    if (path.length === 0) {
      const onlySet = only ? new Set([only.occurrence]) : undefined;
      const replacedNotes = replaceNoteWords(slide.notes, query, value, {
        matchCase: options.matchCase,
        ...(onlySet ? { only: onlySet } : {}),
      });
      if (replacedNotes.text.length > LIMITS.notes) tooLong += hits.length;
      else {
        if (replacedNotes.text !== slide.notes) slide = { ...slide, notes: replacedNotes.text };
        changed += replacedNotes.replaced || hits.length;
      }
      continue;
    }
    const node = nodeAt(slide, path)!;
    if (isLocked(slide, path)) {
      locked += hits.length;
      continue;
    }
    if (node.kind === 'chart') {
      const slots = new Map<number, SlideMatch[]>();
      for (const match of hits) {
        const list = slots.get(match.group);
        if (list) list.push(match);
        else slots.set(match.group, [match]);
      }
      let idx = 0;
      let differs = false;
      const chart = mapChartStrings(node.chart, (text) => {
        const selection = slots.get(idx++);
        if (!selection) return text;
        const result = rewrite([{ text }], selection, value, LIMITS.textChars);
        if (!result) return text;
        const nextText = runsText(result);
        if (nextText !== text) differs = true;
        return nextText;
      });
      if (differs) slide = updateNodeAt(slide, path, () => ({ ...node, chart }));
      changed += hits.length;
      continue;
    }
    const slots = new Map<number, SlideMatch[]>();
    for (const match of hits) {
      const list = slots.get(match.group);
      if (list) list.push(match);
      else slots.set(match.group, [match]);
    }
    let index = 0;
    let count = 0;
    let marks = 0;
    let overflow = false;
    let differs = false;
    const next = mapRuns(node, (runs) => {
      const selection = slots.get(index++);
      const result = selection ? rewrite(runs, selection, value, LIMITS.textChars) : runs;
      if (node.kind === 'table') count = marks = 0;
      if (result === null || (count += runsLength(result)) > LIMITS.textChars || (marks += countMarks(result)) > LIMITS.inlineMarks) overflow = true;
      if (result && result !== runs && runsText(result) !== runsText(runs)) differs = true;
      return result ?? runs;
    });
    if (overflow) tooLong += hits.length;
    else {
      if (differs) slide = updateNodeAt(slide, path, () => next);
      changed += hits.length;
    }
  }
  return { slide, changed, locked, tooLong };
}
