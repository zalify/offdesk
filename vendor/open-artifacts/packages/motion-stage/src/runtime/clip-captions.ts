import { MAX_CLIP_CAPTIONS, clearOfSpans, playSeconds, type PlayedLaidLine } from '@openartifactsai/motion-core';
import { captionLayer } from './captions.ts';
import type { CaptionLine } from './captions.ts';
import { clipCaptions } from './clips.ts';
import { film } from './film.ts';
import type { Cut } from './film.ts';
import { fontFamilies } from './fonts.ts';
import { playedSpan, type SceneClock } from './recut.ts';

const fields = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null;

/** What was laid by hand that says something: laid videos' and heard takes' lines on played time, and where the agent's lines go unshown. */
export interface LaidCaptions {
  lines: readonly PlayedLaidLine[];
  hushed: ReadonlyArray<{ at: number; dur: number }>;
}

/**
 * Puts every line said on the film's one caption layer, so they show in the player and in every export: what the clips
 * say (kit.video's `captions`) and the laid videos, then the narration's (it is heard over a clip, which dips under it),
 * then the takes' (recorded over both). `narration` is the lines it shows: none under its `captions: false`; its
 * `{ style }` styles them all. A clip's lines move with the picture, as the clip does.
 */
export function addClipCaptions(
  cut: Cut,
  narration: readonly CaptionLine[],
  clock: SceneClock,
  laid: LaidCaptions = { lines: [], hushed: [] },
): void {
  const clips: CaptionLine[] = clipCaptions(cut.duration)
    .filter((line) => !clock.hides(line.at))
    .map((line) => {
      const at = clock.back(line.at);
      return { at, dur: playedSpan(clock, line.at, line.dur), text: line.text, ...(line.lang !== undefined ? { lang: line.lang } : {}) };
    });
  if (clips.length === 0 && laid.lines.length === 0 && laid.hushed.length === 0) return;
  const placed = laid.lines.map((line) => ({ ...line, at: playSeconds(line.at) }));
  const said: Array<CaptionLine & { take?: true }> = [...clips, ...placed].sort((a, b) => a.at - b.at).slice(0, MAX_CLIP_CAPTIONS);
  const spoken = clearOfSpans(narration, laid.hushed);
  const shown = [...said.filter((line) => line.take !== true), ...spoken, ...said.filter((line) => line.take === true)];
  if (shown.length === 0) {
    film.captions = null;
    return;
  }
  const style = fields(fields(cut.narration)?.['captions'])?.['style'];
  film.captions = captionLayer(shown, typeof style === 'string' ? style : undefined, Math.min(cut.width, cut.height), fontFamilies.sans);
}
