/** Captions from a transcript's timed stretches, on the seconds of the file it was made from. */

import { MIN_CAPTION_SECONDS, splitSaidText, timeSaidLines } from '@openartifactsai/motion-core';
import type { TranscriptResult } from '@openartifactsai/runtime';
import { useWorking } from '../stores/working.ts';
import * as words from './words.ts';

/** A caption on seconds of the file. */
export interface FileLine {
  at: number;
  dur: number;
  text: string;
}

const ms = (t: number): number => Math.round(t * 1000) / 1000;

/** The transcript's stretches as captions on the file's seconds: each stretch split where it is long, spread over its seconds. */
export function transcriptLines(result: Pick<TranscriptResult, 'segments'>): FileLine[] {
  const out: FileLine[] = [];
  for (const segment of result.segments ?? []) {
    const text = segment.text?.trim() ?? '';
    if (!text || !(segment.end > segment.start)) continue;
    for (const line of timeSaidLines(splitSaidText(text), segment.start, segment.end)) out.push({ at: ms(line.at), dur: ms(line.dur), text: line.text });
  }
  return out;
}

/** The lines within `from`–`to` of the file, cut to it; those left shorter than a caption go. */
export function linesWithin(lines: readonly FileLine[], from: number, to: number): FileLine[] {
  return lines.flatMap((line) => {
    const at = Math.max(from, line.at);
    const end = Math.min(to, line.at + line.dur);
    return end - at >= MIN_CAPTION_SECONDS ? [{ at: ms(at), dur: ms(end - at), text: line.text }] : [];
  });
}

/**
 * Why a video scene cannot be captioned from its sound now, or null: while the agent is at work the captions could not
 * be kept, so the transcript is not asked for (nor paid for) then.
 */
export function clipCaptionBlock(): string | null {
  return useWorking.getState().activity === 'working' ? words.BUSY : null;
}
