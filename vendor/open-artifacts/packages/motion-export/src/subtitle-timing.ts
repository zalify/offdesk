import { subripTime } from '@openartifactsai/motion-core';

export interface TimedWords {
  from: number;
  to: number;
  text: string;
  lang?: string;
}

/** Half-open intervals in file milliseconds. Empty text explicitly clears the previous cue. */
export interface SubtitleSample {
  start: number;
  end: number;
  text: string;
  lang?: string;
}

/**
 * A player presents only the last active line. Sweep boundaries in play order so
 * an interrupted earlier cue can come back and a caption straddling a cut starts at zero.
 * Quantize shared boundaries just once, after the speed change.
 */
export function subtitleSamples(cues: readonly TimedWords[], from: number, to: number, speed = 1): SubtitleSample[] {
  if (!Number.isFinite(to) || !(to > from && from >= 0 && Number.isFinite(speed) && speed > 0)) return [];
  const millis = (value: number): number => Math.round((1000 * (Math.min(to, Math.max(from, value)) - from)) / speed);
  const stop = millis(to);
  const changes: { t: number; id: number; begin: boolean }[] = [];
  cues.forEach(({ from: a, to: b, text }, id) => {
    const start = millis(a),
      end = millis(b);
    if (end > start && text.trim()) changes.push({ t: start, id, begin: true }, { t: end, id, begin: false });
  });
  changes.sort((a, b) => a.t - b.t);
  const active = new Set<number>();
  const out: SubtitleSample[] = [];
  let time = 0;
  const advance = (end: number): void => {
    if (end <= time) return;
    let top = -1;
    for (const id of active) if (id > top) top = id;
    const cue = cues[top];
    const text = cue?.text.replace(/\s+/gu, ' ').trim() ?? '';
    const prev = out.at(-1);
    if (prev && prev.text === text && prev.lang === cue?.lang) prev.end = end;
    else out.push({ start: time, end, text, ...(cue?.lang ? { lang: cue.lang } : {}) });
    time = end;
  };
  for (const { t, id, begin } of changes) {
    advance(t);
    if (begin) active.add(id);
    else active.delete(id);
  }
  advance(stop);
  return out;
}

export function subtitlesText(samples: readonly SubtitleSample[]): string {
  return samples
    .filter((sample) => sample.text)
    .map(
      ({ start, end, text }, i) =>
        `${i + 1}\n${subripTime(start / 1000)} --> ${subripTime(end / 1000)}\n${text.replaceAll('<', '\u2039').replaceAll('>', '\u203a').replaceAll('\\', '/')}\n`,
    )
    .join('\n');
}
