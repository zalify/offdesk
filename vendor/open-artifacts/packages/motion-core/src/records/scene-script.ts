import { isFiniteNumber, isPlainObject } from '../json.ts';
import { MIN_CAPTION_SECONDS } from '../video-clips/captions.ts';
import { cleanSaidText, splitSaidText, timeSaidLines } from '../video-clips/said.ts';
import { withTakeWords } from './laid-captions.ts';
import type { LaidPart } from './laid-place.ts';
import {
  dropUnsaid,
  isLaidSceneKey,
  isLaidTake,
  MAX_LAID_LINES,
  SCENE_SCRIPT_LIMIT,
  SCRIPT_LIMIT,
  type LaidRecord,
  type LaidWord,
} from './laid.ts';

export const TAKE_WORDS_MODULE = 'take-words.json';

export function cleanScript(input: string): string {
  return input
    .split(/\r\n?|\n/u)
    .map((line) => dropUnsaid(cleanSaidText(line)).trim())
    .filter(Boolean)
    .join('\n');
}

export function sceneScript(record: LaidRecord, key: string): string {
  return record.script !== undefined && Object.hasOwn(record.script, key) ? (record.script[key] ?? '') : '';
}

export function scriptSpace(record: LaidRecord, key: string): number {
  let left = SCRIPT_LIMIT;
  for (const [id, text] of Object.entries(record.script ?? {})) if (key !== id) left -= text.length;
  return Math.max(0, Math.min(left, SCENE_SCRIPT_LIMIT));
}

export function writeScript(record: LaidRecord, entries: Readonly<Record<string, string>>, present?: ReadonlySet<string>): LaidRecord {
  const { script: before, ...rest } = record;
  const kept = Object.entries(before ?? {}).filter(([id]) => present === undefined || present.has(id));
  const script = new Map(kept);
  for (const [key, value] of Object.entries(entries)) {
    if (!isLaidSceneKey(key) || (present !== undefined && !present.has(key))) continue;
    const text = cleanScript(value)
      .slice(0, scriptSpace({ ...rest, script: Object.fromEntries(script) }, key))
      .replace(/[\uD800-\uDBFF]$/u, '');
    if (text) script.set(key, text);
    else script.delete(key);
  }
  return script.size ? { ...rest, script: Object.fromEntries(script) } : rest;
}

/** Split paragraphs across a run of blank cards. Any extra paragraphs belong to the last card. */
export function scriptPaste(record: LaidRecord, parts: readonly LaidPart[], start: number, text: string): Record<string, string> | null {
  const pieces = text
    .split(/\r?\n\s*\n/u)
    .map(cleanScript)
    .filter(Boolean);
  const available: string[] = [];
  for (const part of parts.slice(start)) {
    if (sceneScript(record, part.key) !== '' || available.length === pieces.length) break;
    available.push(part.key);
  }
  if (available.length < 2) return null;
  return Object.fromEntries(available.map((id, i) => [id, i === available.length - 1 ? pieces.slice(i).join('\n') : pieces[i]!]));
}

function speakingTime(text: string): number {
  let units = 0;
  for (const letter of text) units += /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u.test(letter) ? 3 : 1;
  return units / 15;
}

export function scriptLength(text: string): number {
  const phrase = cleanScript(text);
  return phrase ? Math.ceil((speakingTime(phrase) + 0.8) * 2) / 2 : 0;
}

export function inScriptScene(part: LaidPart, at: number): boolean {
  return at >= part.start - 0.02 && at < part.start + part.dur - 0.02;
}

/** A person's own words supersede existing cues only for scenes with a script. */
export function readingCues(record: LaidRecord, parts: readonly LaidPart[], spoken?: readonly LaidWord[] | null): LaidWord[] {
  const written = parts.filter((p) => sceneScript(record, p.key) !== '');
  const lines = (spoken ?? []).filter((line) => !written.some((p) => inScriptScene(p, line.at)));
  for (const part of written) {
    const text = sceneScript(record, part.key);
    const from = part.start + Math.min(0.3, part.dur / 4);
    const end = Math.min(part.start + part.dur, from + Math.max(1, speakingTime(text)));
    lines.push(...timeSaidLines(text.split('\n').flatMap(splitSaidText), from, end));
  }
  return lines.sort((a, b) => a.at - b.at);
}

const ms = (t: number): number => Math.round(t * 1000) / 1000;

/** Import captions in file time. A recording can occupy several non-contiguous pieces after a cut. */
export function applyTakeWords(record: LaidRecord, payload: unknown): LaidRecord {
  if (!isPlainObject(payload)) return record;
  let updated = record;
  if (isPlainObject(payload.script)) {
    const entries: [string, string][] = [];
    for (const [key, value] of Object.entries(payload.script)) if (typeof value === 'string') entries.push([key, value]);
    updated = writeScript(record, Object.fromEntries(entries));
  }
  const takes = payload.takes;
  if (!isPlainObject(takes)) return updated;
  for (const item of record.items) {
    if (!isLaidTake(item) || !item.asset || !Object.hasOwn(takes, item.asset)) continue;
    const lines = takes[item.asset];
    if (!Array.isArray(lines)) continue;
    const from = item.from ?? 0;
    const words: LaidWord[] = [];
    for (const line of lines) {
      if (!isPlainObject(line) || !isFiniteNumber(line.at) || !isFiniteNumber(line.dur) || typeof line.text !== 'string') continue;
      const start = Math.max(from, line.at);
      const length = ms(Math.min(line.at + line.dur, from + item.dur) - start);
      const text = dropUnsaid(cleanSaidText(line.text)).trim();
      if (length >= MIN_CAPTION_SECONDS && text) words.push({ at: ms(start), dur: length, text });
      if (words.length >= MAX_LAID_LINES) break;
    }
    updated = withTakeWords(updated, item.id, words) ?? updated;
  }
  return updated;
}
