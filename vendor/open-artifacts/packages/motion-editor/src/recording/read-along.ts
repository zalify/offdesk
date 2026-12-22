/** What to read while recording a voiceover: the agent's spoken lines, or the scenes when nothing is spoken. */

import type { LaidPart } from '@openartifactsai/motion-core';

export interface ReadAlongLine {
  at: number;
  dur: number;
  text: string;
  /** A scene to talk over rather than words to say. */
  cue?: true;
}

/** A spoken line shows this long before it starts. */
export const READ_ALONG_LEAD = 0.4;
/** How much of what is already said stays in view. */
const TAIL_CHARS = 40;

const words = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'word' }) : null;

export function readAlongLines(spoken: readonly { at: number; dur: number; text: string }[] | null, parts: readonly LaidPart[]): ReadAlongLine[] {
  const said = (spoken ?? [])
    .map((line) => ({ at: line.at, dur: line.dur, text: line.text.trim() }))
    .filter((line) => line.text !== '')
    .sort((a, b) => a.at - b.at);
  if (said.length > 0) return said;
  return parts.map((part, index): ReadAlongLine => ({ at: part.start, dur: part.dur, text: part.label ?? `Scene ${index + 1}`, cue: true }));
}

/** The line on at `t`, how much of it is said by then (0…1), and the one after. */
export function readAlongAt(lines: readonly ReadAlongLine[], t: number): { now: ReadAlongLine | null; said: number; next: ReadAlongLine | null } {
  const startsBy = (line: ReadAlongLine): number => line.at - (line.cue === true ? 0 : READ_ALONG_LEAD);
  let on = -1;
  for (let index = 0; index < lines.length && startsBy(lines[index]!) <= t; index += 1) on = index;
  const now = lines[on] ?? null;
  const said = now === null ? 0 : now.cue === true || now.dur <= 0 ? 1 : Math.min(1, Math.max(0, (t - now.at) / now.dur));
  return { now, said, next: lines[on + 1] ?? null };
}

/** `text` cut where `said` of it is said, at the end of the last whole word before there. */
export function splitSaidWords(text: string, said: number): [string, string] {
  const at = Math.round(text.length * said);
  if (at >= text.length) return [text, ''];
  const cut = words === null ? Math.max(0, text.lastIndexOf(' ', at)) : lastWordEndBy(words, text, at);
  return [text.slice(0, cut), text.slice(cut)];
}

/** Where the last word that ends by `at` ends (0 when none does). */
function lastWordEndBy(segmenter: Intl.Segmenter, text: string, at: number): number {
  let end = 0;
  for (const { segment, index, isWordLike } of segmenter.segment(text)) {
    const after = index + segment.length;
    if (after > at) break;
    if (isWordLike === true) end = after;
  }
  return end;
}

/** Only the end of what is said stays, starting at a whole word. */
export function readAlongTail(said: string): string {
  const chars = Array.from(said);
  if (chars.length <= TAIL_CHARS) return said;
  return `…${chars.slice(-TAIL_CHARS).join('').replace(/^\S*\s/u, '')}`;
}
