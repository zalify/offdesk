
/** A meeting is an ordered series of plain records in layout/<sequence>. */
import { documentSha256 } from './sync/doc-hash.ts';
import type { DocumentMap, DocumentValue } from './sync/engine.ts';

export const MEETING_PATH = 'board/layout';
export const MEETING_INPUT = /^layout\/(\d{1,9})$/;

/** Store comparisons, never a second copy of the spoken words. */
export interface MeetingState {
  digest: string;
  top: number;
  left: number;
  managed: Record<string, string>;
  at?: number;
  latest?: string;
  finished?: true;
}

export interface Entry {
  id: string;
  text: string;
  value: string;
  mark: string;
  children: Entry[];
}

export interface Discussion {
  id: string;
  title: string;
  subtitle: string;
  blocks: Map<string, { mode: string; title: string; items: Map<string, Entry>; links: [string, string, string][] }>;
  parked: boolean;
}

export interface Minutes {
  title: string;
  people: string[];
  sections: Map<string, Discussion>;
  summary: Map<string, Map<string, Entry>>;
  at?: number;
  latest?: string;
  finished: boolean;
  omit: (text: string) => boolean;
}

const isObject = (value: unknown): value is DocumentValue => !!value && typeof value === 'object' && !Array.isArray(value);
const list = (value: unknown, cap: number): unknown[] => Array.isArray(value) ? value.slice(0, cap) : [];
const strings = (value: unknown, cap: number) => list(value, cap).map(word).filter(Boolean);
const word = (value: unknown): string => typeof value === 'string' || typeof value === 'number'
  ? String(value).slice(0, 320).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ').trim() : '';
const key = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

export function readMeetingState(value: unknown): MeetingState | undefined {
  if (!isObject(value) || typeof value.digest !== 'string' || !/^[\da-f]{24}$/.test(value.digest)
      || typeof value.top !== 'number' || !Number.isFinite(value.top) || Math.abs(value.top) > 100000
      || typeof value.left !== 'number' || !Number.isFinite(value.left) || Math.abs(value.left) > 100000
      || !isObject(value.managed)) return;
  const entries = Object.entries(value.managed);
  if (entries.length > 3000 || entries.some(([id, hash]) => !/^L\d+\.[a-f0-9]{16}$/.test(id) || typeof hash !== 'string' || !/^([a-f0-9]{16}|-)$/u.test(hash))) return;
  return value as unknown as MeetingState;
}

export function layoutSteps(documents: DocumentMap): [number, DocumentValue][] {
  const result: [number, DocumentValue][] = [];
  for (const [path, doc] of documents) {
    const found = MEETING_INPUT.exec(path);
    if (found) result.push([Number(found[1]), doc]);
  }
  return result.sort(([a], [b]) => a - b);
}

/** Replace or drop a single card without replacing adjacent cards in the same lane. */
function updateEntries(entries: Map<string, Entry>, source: unknown, depth = 0): void {
  for (const item of list(source, depth ? 12 : 40)) {
    const fields = isObject(item) ? item : {};
    const line = isObject(item) ? word(fields.text ?? fields.name ?? fields.title) : word(item);
    const marker = /^([+x?!-])\s+/.exec(line)?.[1];
    const text = marker ? line.slice(2).trim() : line;
    const id = word(fields.id).slice(0, 40) || (text && documentSha256(key(text)).slice(0, 16));
    if (!id) continue;
    const before = entries.get(id);
    const mark = word(fields.mark ?? marker ?? before?.mark);
    if (mark === 'x' || fields.gone === true) {
      entries.delete(id);
      continue;
    }
    if ((!text && !before) || (!before && entries.size >= 60)) continue;
    const children = new Map(before?.children.map(child => [child.id, child]));
    if (depth < 2) updateEntries(children, fields.kids ?? fields.items, depth + 1);
    entries.set(id, {
      id, text: text || before?.text || '', mark,
      value: word(fields.value ?? before?.value), children: Array.from(children.values()),
    });
  }
}

function applySection(state: Minutes, raw: DocumentValue): void {
  const title = word(raw.title ?? raw.name);
  const former = key(word(raw.was));
  const id = word(raw.id).slice(0, 40) || (former
    ? [...state.sections.values()].find(section => key(section.title) === former)?.id
    : undefined) || key(title);
  if (!id || (!state.sections.has(id) && state.sections.size >= 60)) return;
  const section: Discussion = state.sections.get(id) ?? { id, title, subtitle: '', blocks: new Map(), parked: false };
  if (title) section.title = title;
  if (raw.says !== undefined || raw.answer !== undefined || raw.question !== undefined) {
    section.subtitle = word(raw.says) || word(raw.answer) || word(raw.question);
  }
  section.parked = raw.mark === 'x' || raw.parked !== undefined || raw.live === false;
  const blocks = raw.blocks ?? (raw.groups ? [{ form: 'layers', items: raw.groups }] : raw.items ? [{ form: 'cards', items: raw.items }] : []);
  for (const [index, part] of list(blocks, 8).entries()) {
    if (!isObject(part)) continue;
    const uid = word(part.id) || String(index);
    if (part.mark === 'x') {
      section.blocks.delete(uid);
      continue;
    }
    const block = section.blocks.get(uid) ?? { mode: 'cards', title: '', items: new Map<string, Entry>(), links: [] };
    block.mode = word(part.form) || block.mode;
    block.title = word(part.title ?? part.name ?? block.title);
    updateEntries(block.items, part.items);
    if (Array.isArray(part.links)) {
      block.links = part.links.slice(0, 40).flatMap((value: unknown): [string, string, string][] =>
        isObject(value) ? [[word(value.from), word(value.to), word(value.label ?? value.text)]] : []);
    }
    section.blocks.set(uid, block);
  }
  state.sections.set(id, section);
  if (!section.parked) state.latest = id;
}

/** Exclusions apply to earlier notes, too. Use literal tokens, including CJK names. */
function omissions(records: readonly [number, DocumentValue][]): (text: string) => boolean {
  const patterns = new Set<string>();
  const exceptions = new Set<string>();
  for (const [, record] of records) {
    for (const name of strings(record.person, 3)) {
      for (const token of [name, ...name.split(/\s+/)]) if (token.length > 1) patterns.add(key(token));
    }
    for (const token of strings(record.off, 60)) patterns.add(key(token));
    for (const token of strings(record.except, 60)) exceptions.add(key(token));
    for (const token of strings(record.back, 60)) patterns.delete(key(token));
  }
  const matches = [...patterns].filter(value => value && !exceptions.has(value)).slice(0, 240);
  if (matches.length === 0) return () => false;
  const tests = matches.map(value => {
    if (/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}]/u.test(value)) return (text: string) => text.includes(value);
    const literal = value.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${literal}(?![\\p{L}\\p{N}])`, 'u');
    return (text: string) => pattern.test(text);
  });
  return text => {
    if (!text) return false;
    let cleaned = key(text);
    for (const phrase of exceptions) if (phrase) cleaned = cleaned.replaceAll(phrase, '');
    return tests.some(test => test(cleaned));
  };
}

export function collectMinutes(records: readonly [number, DocumentValue][]): Minutes {
  const state: Minutes = { title: '', sections: new Map(), summary: new Map(), people: [], finished: false, omit: omissions(records) };
  const begin = Math.max(0, records.findLastIndex(([n, value]) => value.carried === n));
  for (const [, update] of records.slice(begin)) {
    const recap = isObject(update.recap) ? update.recap : undefined;
    const heading = isObject(update.cover) ? update.cover.title : update.cover;
    state.title = word(recap?.headline ?? heading ?? update.topic) || state.title;
    if (update.names || recap?.names) state.people = strings(update.names ?? recap?.names, 40).filter(name => !state.omit(name));
    for (const candidate of list(update.stops ?? update.sections, 40)) if (isObject(candidate)) applySection(state, candidate);
    for (const field of ['park', 'unpark', 'remove']) {
      for (const item of list(update[field], 40)) {
        const id = isObject(item) ? word(item.id ?? item.name) : word(item);
        const target = state.sections.get(id) ?? [...state.sections.values()].find(section => key(section.title) === key(id));
        if (target) target.parked = field !== 'unpark';
      }
    }
    for (const field of ['decided', 'next', 'open', 'small', 'also']) {
      if (!(field in update) && !recap?.[field]) continue;
      const items = field === 'open' && recap?.open ? new Map<string, Entry>() : (state.summary.get(field) ?? new Map<string, Entry>());
      updateEntries(items, recap?.[field] ?? update[field]);
      state.summary.set(field, items);
    }
    const when = typeof update.at === 'number' ? update.at : Date.parse(word(update.at));
    if (Number.isFinite(when)) state.at = when;
    state.finished = !!recap || update.closed === true || update.end === true;
  }
  return state;
}
