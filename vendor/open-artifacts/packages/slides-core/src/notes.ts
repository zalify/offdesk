/**
 * Structured speaker notes stored as plain markdown-compatible text inside `<aside>`.
 *
 * Supports inline bold (`**text**` or `<b>text</b>`), italic (`*text*` or `<i>text</i>`),
 * bold-italic (`***text***`), and nested bullet (`- `, `* `, `• `) or numbered (`1. `) lists
 * up to 4 levels deep while preserving plain text readability and search/replace offsets.
 */

export interface NoteRun {
  text: string;
  bold?: true;
  italic?: true;
}

export interface NoteLine {
  runs: NoteRun[];
  list: 'bullet' | 'number' | null;
  level: number;
  mark: string;
  n: number;
  first: number | null;
}

export const MAX_NOTE_LEVEL = 4;

const BULLET_GLYPHS = ['\u2022', '\u25e6', '\u25aa\ufe0e'] as const;
const MARKER_START = /^ *(?:[-\u2022*]|\d{1,3}\.) /;
const ESCAPED_MARKER = /^( *(?:\d{1,3})?)\\([-\u2022.](?= ))/;
const SENTINEL_STAR = '\ufdd0';

function normalizeSpaces(raw: string): string {
  return raw.replace(
    /[\t\r\f]|(?<!\S)\u00a0|\u00a0(?!\S)|(?<=^\s*(?:[-\u2022*]|\d{1,3}\.))\u00a0/gm,
    ' ',
  );
}

function stripMarkerEscape(line: string): string {
  let i = 0;
  while (i < line.length && line[i] === ' ') i++;
  if (line.startsWith('\\* ', i)) return `${line.slice(0, i)}* ${line.slice(i + 3)}`;
  return line.replace(ESCAPED_MARKER, '$1$2');
}

/** Removes trailing blank or marker-only lines and leading blank line. */
export function trimNotes(raw: string): string {
  const rows = normalizeSpaces(raw).split('\n');
  while (rows.length > 0) {
    const tail = rows[rows.length - 1]!.replaceAll('\u00a0', ' ').replace(MARKER_START, '').trim();
    if (tail !== '') break;
    rows.pop();
  }
  return rows.join('\n').replace(/^\s*\n/, '').trimEnd();
}

const OPEN_BOUNDARY = "^|[\\s\\\\\\p{Ps}\\u2014\\u00a1\\u00bf]|(?<!\\S)[\"'\\p{Pi}\\p{Pf}]";
const BEFORE_STRONG = '(?<![\\w\\u00c0-\\u052f\\u1e00-\\u1eff)]\\*{0,2})';
const MIDWORD_STAR = new RegExp(`(?<!\\*|${OPEN_BOUNDARY})\\*(?=[\\p{L}\\p{N}_])`, 'gu');

function emphasisPattern(before: string, delim: string): string {
  return `(${before}${delim}(?!\\s)([^*]+)(?<!\\s)(?:(?<!\\d)${delim}|${delim}(?!\\*?\\d)))`;
}

const EMPHASIS_RE = new RegExp(
  [
    emphasisPattern(BEFORE_STRONG, '\\*{3}'),
    emphasisPattern(BEFORE_STRONG, '\\*{2}'),
    emphasisPattern(`(?<=${OPEN_BOUNDARY}|\\*{3})`, '\\*'),
  ].join('|'),
  'gu',
);

function splitInlineTag(text: string, tag: 'b' | 'i'): Array<{ text: string; tagged: boolean }> {
  const open = `<${tag}>`;
  const close = `</${tag}>`;
  const out: Array<{ text: string; tagged: boolean }> = [];
  let pos = 0;
  while (pos < text.length) {
    const start = text.indexOf(open, pos);
    if (start < 0) {
      out.push({ text: text.slice(pos), tagged: false });
      break;
    }
    const end = text.indexOf(close, start + open.length);
    if (end < 0) {
      out.push({ text: text.slice(pos), tagged: false });
      break;
    }
    const inner = text.slice(start + open.length, end);
    const nestedOpen = inner.lastIndexOf(open);
    if (nestedOpen >= 0) {
      const realStart = start + open.length + nestedOpen;
      if (realStart > pos) out.push({ text: text.slice(pos, realStart), tagged: false });
      const body = text.slice(realStart + open.length, end);
      if (body) out.push({ text: body, tagged: true });
      else out.push({ text: open + close, tagged: false });
      pos = end + close.length;
      continue;
    }
    if (start > pos) out.push({ text: text.slice(pos, start), tagged: false });
    if (inner) out.push({ text: inner, tagged: true });
    else out.push({ text: open + close, tagged: false });
    pos = end + close.length;
  }
  return out;
}

function unescapeTagGuards(text: string): string {
  return text
    .replaceAll('<\u200cb>', '<b>')
    .replaceAll('<\u200c/b>', '</b>')
    .replaceAll('<\u200ci>', '<i>')
    .replaceAll('<\u200c/i>', '</i>');
}

function stripPrivateSentinels(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const cp = text.charCodeAt(i);
    if (cp >= 0xfdd0 && cp <= 0xfdd4) continue;
    out += text[i];
  }
  return out;
}

function maskMidwordStars(text: string): string {
  return text.replace(MIDWORD_STAR, SENTINEL_STAR);
}

function emphasisSignature(text: string): string {
  return (maskMidwordStars(text).match(EMPHASIS_RE) ?? []).map((s) => s.replaceAll(SENTINEL_STAR, '*')).join();
}

/** Parses one line of note text into bold/italic runs. */
export function parseNoteRuns(raw: string): NoteRun[] {
  const escaped = raw.replace(/\\\*/g, SENTINEL_STAR);
  const useEscaped = raw.includes('\\*') && emphasisSignature(raw) !== emphasisSignature(escaped);
  const prepared = maskMidwordStars(useEscaped ? escaped : raw);

  const starRuns: NoteRun[] = [];
  let cursor = 0;
  for (const match of prepared.matchAll(EMPHASIS_RE)) {
    const start = match.index ?? 0;
    if (start > cursor) starRuns.push({ text: prepared.slice(cursor, start) });
    const entry: NoteRun = { text: match[2] ?? match[4] ?? match[6] ?? '' };
    if (match[2] || match[4]) entry.bold = true;
    if (match[2] || match[6]) entry.italic = true;
    starRuns.push(entry);
    cursor = start + match[0].length;
  }
  if (cursor < prepared.length) starRuns.push({ text: prepared.slice(cursor) });

  let runs = starRuns;
  for (const [tag, flag] of [
    ['b', 'bold'],
    ['i', 'italic'],
  ] as const) {
    const expanded: NoteRun[] = [];
    for (const run of runs) {
      for (const seg of splitInlineTag(run.text, tag)) {
        if (!seg.text) continue;
        expanded.push(seg.tagged ? { ...run, text: seg.text, [flag]: true } : { ...run, text: seg.text });
      }
    }
    runs = expanded;
  }

  return runs.map((run) => ({
    ...run,
    text: unescapeTagGuards(run.text).replaceAll(SENTINEL_STAR, '*'),
  }));
}

/** Plain text content of one parsed note line. */
export function noteLineText(line: Pick<NoteLine, 'runs'>): string {
  return line.runs.map((run) => run.text).join('');
}

/** Parses full speaker notes string into structured lines with list levels and numbers. */
export function parseNoteLines(raw: string): NoteLine[] {
  const indents: number[] = [];
  let activeChain: NoteLine[] = [];

  return normalizeSpaces(raw)
    .split('\n')
    .map((lineRaw) => {
      const cleaned = stripPrivateSentinels(lineRaw);
      const match = /^( *)(?:([-\u2022*])|(\d{1,3})\.) (.*)$/.exec(cleaned);
      const indent = match?.[1]?.length ?? 0;
      if (!match || (indent > 0 && indents.length === 0)) {
        indents.length = 0;
        const first = activeChain[0]?.list === 'number' ? null : 0;
        activeChain = [];
        const content = match ? cleaned : stripMarkerEscape(cleaned);
        return { runs: parseNoteRuns(content), list: null, level: 0, mark: '', n: 0, first };
      }

      while (indents.length > 0 && indents[indents.length - 1]! > indent) indents.pop();
      if (indents.length === 0 || (indents[indents.length - 1]! < indent && indents.length <= MAX_NOTE_LEVEL)) {
        indents.push(indent);
      }

      const depth = indents.length - 1;
      const isBullet = Boolean(match[2]);
      const orderNum = isBullet ? 0 : Number(match[3] ?? 0);
      const prior = activeChain[depth];
      let firstVal: number | null = orderNum;
      if (prior && prior.list === 'number') {
        firstVal = prior.n + 1 === orderNum ? prior.first : null;
      }
      const mark = isBullet ? BULLET_GLYPHS[depth % BULLET_GLYPHS.length]! : `${orderNum}.`;
      const item: NoteLine = {
        runs: parseNoteRuns(match[4] ?? ''),
        list: isBullet ? 'bullet' : 'number',
        level: depth,
        n: orderNum,
        first: firstVal,
        mark,
      };
      activeChain = activeChain.slice(0, depth);
      activeChain.push(item);
      return item;
    });
}

/** Escapes special markdown formatting characters inside a plain text segment. */
function serializeRunText(text: string): string {
  return text
    .replaceAll('<b>', '<\u200cb>')
    .replaceAll('</b>', '<\u200c/b>')
    .replaceAll('<i>', '<\u200ci>')
    .replaceAll('</i>', '<\u200c/i>');
}

/** Serializes structured note lines back to `<aside>` markdown text. */
export function serializeNoteLines(lines: readonly Pick<NoteLine, 'runs' | 'list' | 'level' | 'n'>[]): string {
  return lines
    .map((line) => {
      const body = line.runs
        .map((run) => {
          const text = serializeRunText(run.text);
          if (run.bold && run.italic) return `***${text}***`;
          if (run.bold) return `**${text}**`;
          if (run.italic) return `*${text}*`;
          return text;
        })
        .join('');
      if (line.list === 'bullet') return `${'  '.repeat(line.level)}- ${body}`;
      if (line.list === 'number') return `${'  '.repeat(line.level)}${Math.max(1, line.n || 1)}. ${body}`;
      return body;
    })
    .join('\n');
}

/** Flattened visible text and per-line boundaries of formatted notes (used by Find & Replace). */
export function displayedNotes(raw: string): { text: string; lines: NoteLine[] } {
  const lines = parseNoteLines(raw);
  return { text: lines.map(noteLineText).join('\n'), lines };
}

/**
 * Replaces matching occurrences in the visible text of speaker notes while keeping
 * list markers and inline bold/italic formatting intact.
 */
export function replaceNoteWords(
  raw: string,
  query: string,
  replacement: string,
  options: { matchCase?: boolean; only?: ReadonlySet<number> } = {},
): { text: string; replaced: number } {
  if (!query) return { text: raw, replaced: 0 };
  const lines = parseNoteLines(raw);
  const needle = options.matchCase ? query : query.toLowerCase();
  let matchOrdinal = 0;
  let replaced = 0;

  const nextLines = lines.map((line) => {
    const plain = noteLineText(line);
    const hay = options.matchCase ? plain : plain.toLowerCase();
    const hits: Array<[number, number]> = [];
    let pos = 0;
    while (pos <= hay.length - needle.length) {
      const found = hay.indexOf(needle, pos);
      if (found < 0) break;
      const ord = matchOrdinal++;
      if (!options.only || options.only.has(ord)) {
        hits.push([found, found + query.length]);
        replaced++;
      }
      pos = found + Math.max(1, query.length);
    }
    if (hits.length === 0) return line;

    // Project replacements onto runs preserving formatting at each match's start offset.
    let runs = line.runs.map((r) => ({ ...r }));
    for (let h = hits.length - 1; h >= 0; h--) {
      const [start, end] = hits[h]!;
      const updated: NoteRun[] = [];
      let offset = 0;
      let inserted = false;
      for (const run of runs) {
        const runStart = offset;
        const runEnd = offset + run.text.length;
        offset = runEnd;
        if (runEnd <= start || runStart >= end) {
          updated.push(run);
          continue;
        }
        const before = run.text.slice(0, Math.max(0, start - runStart));
        const after = run.text.slice(Math.max(0, end - runStart));
        if (before) updated.push({ ...run, text: before });
        if (!inserted) {
          if (replacement) updated.push({ ...run, text: replacement });
          inserted = true;
        }
        if (after) updated.push({ ...run, text: after });
      }
      runs = mergeAdjacentNoteRuns(updated);
    }
    return { ...line, runs };
  });

  if (replaced === 0) return { text: raw, replaced: 0 };
  return { text: serializeNoteLines(nextLines), replaced };
}

function mergeAdjacentNoteRuns(runs: NoteRun[]): NoteRun[] {
  const out: NoteRun[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const prev = out[out.length - 1];
    if (prev && Boolean(prev.bold) === Boolean(run.bold) && Boolean(prev.italic) === Boolean(run.italic)) {
      prev.text += run.text;
    } else {
      out.push(run);
    }
  }
  return out;
}
