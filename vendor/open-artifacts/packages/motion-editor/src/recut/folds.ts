/**
 * The folds on the scene strip: a mark where a video scene's clip leaves out footage at its start or end, saying how
 * much, with a way to put it back. Footage another scene of the same video plays is not left out, and less than a
 * tenth of a second gets no fold.
 */

/** A video scene's clip as the folds read it, in the video's own seconds. */
export interface FoldClip {
  scene: string;
  /** Its place among the parts. */
  index: number;
  /** The video it plays (its asset ref). */
  video: string;
  /** Where the clip starts and ends in the video. */
  from: number;
  to: number;
  /** The video's length, `null` while not known. */
  length: number | null;
  /** How far back its start may go, and its end forward (the film's length limit allowing). */
  startMin: number;
  endMax: number;
  /** Where the part starts and ends on the strip, in seconds as played. */
  at: number;
  end: number;
}

export interface Fold {
  id: string;
  kind: 'start' | 'end' | 'hidden';
  name?: string;
  drawn?: boolean;
  scene: string;
  index: number;
  /** Where it sits on the strip, in seconds as played. */
  at: number;
  /** How much of the video is left out, in its seconds. */
  secs: number;
  /** The clip that puts it back as far as the film allows; `null`: none of it can go back. */
  back: readonly [number, number] | null;
}

export const MIN_FOLD_SECONDS = 0.1;
const NEAR = 1e-3;

export function trimFolds(clips: readonly FoldClip[]): Fold[] {
  const folds: Fold[] = [];
  for (const clip of clips) {
    const same = clips.filter((other) => other !== clip && clip.video !== '' && other.video === clip.video);
    const before = Math.max(0, ...same.filter((other) => other.to <= clip.from + NEAR).map((other) => other.to));
    const startCovered =
      same.some((other) => Math.abs(other.to - before) < NEAR && other.to > NEAR) ||
      same.some((other) => other.from < clip.from - NEAR && other.to > clip.from - MIN_FOLD_SECONDS);
    if (clip.from - before >= MIN_FOLD_SECONDS && !startCovered) {
      const from = Math.max(before, clip.startMin);
      folds.push({
        id: `${clip.scene}:start`,
        kind: 'start',
        scene: clip.scene,
        index: clip.index,
        at: clip.at,
        secs: clip.from - before,
        back: from < clip.from - NEAR ? [from, clip.to] : null,
      });
    }
    const afters = same.filter((other) => other.from >= clip.to - NEAR).map((other) => other.from);
    const after = afters.length > 0 ? Math.min(...afters) : clip.length;
    const endCovered = same.some((other) => other.to > clip.to + NEAR && other.from < clip.to + MIN_FOLD_SECONDS);
    if (after !== null && after - clip.to >= MIN_FOLD_SECONDS && !endCovered) {
      const to = Math.min(after, clip.endMax);
      folds.push({
        id: `${clip.scene}:end`,
        kind: 'end',
        scene: clip.scene,
        index: clip.index,
        at: clip.end,
        secs: after - clip.to,
        back: to > clip.to + NEAR ? [clip.from, to] : null,
      });
    }
  }
  return folds;
}

/** The folds in time order (at one place, an end before a start), each with its place among those at the same time. */
export function stackFolds(folds: readonly Fold[]): { fold: Fold; n: number; of: number }[] {
  const order = { end: 0, hidden: 1, start: 2 } as const;
  const sorted = [...folds].sort((a, b) => (Math.abs(a.at - b.at) > NEAR ? a.at - b.at : order[a.kind] - order[b.kind]));
  return sorted.map((fold) => {
    const here = sorted.filter((other) => Math.abs(other.at - fold.at) < NEAR);
    return { fold, n: here.indexOf(fold), of: here.length };
  });
}

/** Moves the tabs right until none overlap, then back left so each fits within `width`. */
export function spreadFoldTabs(boxes: readonly { x: number; w: number }[], width: number, gap: number): number[] {
  const xs = boxes.map((box) => box.x);
  for (let index = 1; index < xs.length; index++) xs[index] = Math.max(xs[index] ?? 0, (xs[index - 1] ?? 0) + (boxes[index - 1]?.w ?? 0) + gap);
  for (let index = xs.length - 1; index >= 0; index--) {
    const limit = index === xs.length - 1 ? width : (xs[index + 1] ?? width) - gap;
    xs[index] = Math.max(0, Math.min(xs[index] ?? 0, limit - (boxes[index]?.w ?? 0)));
  }
  return xs;
}

/** A fold's length: "1:05" from a minute up, else seconds, in tenths under ten. */
export function foldLength(seconds: number): string {
  if (seconds >= 60) return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
  const shown = seconds < 10 ? Math.round(seconds * 10) / 10 : Math.round(seconds);
  return new Intl.NumberFormat(undefined, {
    style: 'unit',
    unit: 'second',
    unitDisplay: 'narrow',
    maximumFractionDigits: seconds < 10 ? 1 : 0,
  }).format(shown);
}

/** Hidden cards occupy no space. Their handles sit on the join where they can be put back. */
export function hiddenFolds(
  parts: readonly { key: string | null; playStart: number; playDur: number }[],
  gone: readonly { id: string; name: string; before: string | null }[],
): Fold[] {
  const end = parts.at(-1);
  if (!end) return [];
  return gone.flatMap((row) => {
    if (parts.some((p) => p.key === row.id)) return [];
    const index = row.before === null ? parts.length : parts.findIndex((p) => p.key === row.before);
    if (index < 0) return [];
    const at = parts[index]?.playStart ?? end.playStart + end.playDur;
    return [{ id: row.id + ':hidden', kind: 'hidden', scene: row.id, index, at, secs: 0, back: null, name: row.name }];
  });
}
