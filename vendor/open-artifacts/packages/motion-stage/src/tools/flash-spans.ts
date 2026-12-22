/** How long a look of the whole film goes on scanning it for flashing (seconds). */
export const LOOK_FLASH_SECONDS = 5;
/** How long the flashes tool may scan at the most (seconds). */
export const MOST_FLASH_SECONDS = 20;
/** Film looked at on each side of a cut, and around a short scene (seconds). */
const CUT_MARGIN = 1.05;
/** A scene this long or shorter is looked at whole: a quick run of short scenes flashes. */
const SHORT_SCENE = 1;
/** Pictures that may fail in a row before a scan gives up. */
export const MOST_MISSED_PICTURES = 2;
/** A scan asked to start somewhere looks this far before it (seconds). */
export const FIRST_LEAD = 0.2;

export type FlashSpan = readonly [from: number, to: number];

/** Where a scan found flashing: a moment of the film as played, and the scene there. */
export interface FlashFound {
  at: number;
  scene: string | null;
}

export interface FlashScan {
  found: FlashFound | null;
  /** The whole film was scanned. */
  done: boolean;
  /** Pictures looked at. */
  pictures: number;
}

/** Overlapping or touching spans as one each, in order. */
function joined(spans: readonly FlashSpan[]): FlashSpan[] {
  const out: [number, number][] = [];
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last !== undefined && from <= last[1]) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

/**
 * The stretches of a film `length` long to scan for flashing, likeliest first: around each cut and each short scene,
 * then, a margin into its neighbours, each stretch between them.
 */
export function flashSpans(length: number, scenes: readonly { at: number; length: number }[]): FlashSpan[] {
  const inFilm = (from: number, to: number): FlashSpan => [Math.max(0, from), Math.min(length, to)];
  const likely: FlashSpan[] = [];
  for (const scene of scenes) {
    if (scene.at > 0) likely.push(inFilm(scene.at - CUT_MARGIN, scene.at + 2 * CUT_MARGIN));
    if (scene.length <= SHORT_SCENE) likely.push(inFilm(scene.at - CUT_MARGIN, scene.at + scene.length + CUT_MARGIN));
  }
  const first = joined(likely);
  const rest: FlashSpan[] = [];
  let covered = 0;
  for (const [from, to] of first) {
    if (from > covered) rest.push(inFilm(covered - CUT_MARGIN, from + CUT_MARGIN));
    covered = Math.max(covered, to);
  }
  if (covered < length) rest.push(inFilm(covered - CUT_MARGIN, length));
  return [...first, ...rest].filter(([from, to]) => to > from);
}

/** A scan asked to look near `at` first: the stretch from just before it to two margins after. */
export function firstFlashSpan(at: number, length: number): FlashSpan | null {
  const from = Math.max(0, at - FIRST_LEAD);
  const to = Math.min(length, at + 2 * CUT_MARGIN);
  return to > from ? [from, to] : null;
}

/** What a look says when it found flashing. */
export function flashFoundLine(found: FlashFound): string {
  const scene = found.scene === null ? '' : `, in scene ${found.scene}`;
  return `flashes too fast from ${found.at.toFixed(2)} s${scene}: more than three flashes in one second`;
}
