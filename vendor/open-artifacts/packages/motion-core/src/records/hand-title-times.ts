/**
 * When a title shows, on both clocks. A title keeps its times in its scene's own seconds; the timeline shows them as
 * played, where a scene may be longer or shorter than the film made it, or played in pieces next to each other (a
 * run). Pure: the parts come in as numbers.
 */

import { MAX_HAND_TITLE_TIME, sceneKeyOrIndex, type HandTitle } from './hand-titles.ts';

/** The shortest a title shows, in its scene's own seconds. */
export const MIN_TITLE_SECONDS = 0.3;
/** How long a title added at the playhead shows, in played seconds. */
export const DEFAULT_TITLE_SECONDS = 3;

type Times = Pick<HandTitle, 'from' | 'to'>;

/** How much later than the latest a title may start and still count as starting in the scene. */
const START_SLACK = 0.006;

/**
 * When the scene now ends before some of its titles start (it got shorter), the times that bring them back into it:
 * the empty stretches between titles go first, from the last one back, then everything after the last title that
 * still has room is scaled down to fit. Times up to that title stay. `null` when every title starts in the scene.
 */
export function titleTimeSqueeze(titles: readonly Times[], length: number): ((time: number) => number) | null {
  const startOf = (title: Times): number => title.from ?? 0;
  const endOf = (title: Times): number => title.to ?? startOf(title) + DEFAULT_TITLE_SECONDS;
  const late = (title: Times): boolean => startOf(title) > length - MIN_TITLE_SECONDS + START_SLACK;
  if (!(length > 0) || !titles.some(late)) return null;
  // The latest start of a title in time from which every title on gets its shortest run before the scene ends.
  const onFrom = (start: number): number => titles.filter((title) => startOf(title) >= start).length;
  let fixed = 0;
  for (const start of titles.filter((title) => !late(title)).map(startOf).sort((one, other) => other - one)) {
    if (length - start < MIN_TITLE_SECONDS * onFrom(start)) continue;
    fixed = start;
    break;
  }
  const reach = titles.filter(late).reduce((furthest, title) => Math.max(furthest, endOf(title)), -Infinity);
  let over = reach - length;
  if (!(over > 0)) return null;
  const spans: Array<[number, number]> = titles.map((title) => [startOf(title), endOf(title)]);
  spans.sort((one, other) => one[0] - other[0]);
  const empty: [number, number][] = [];
  let covered = 0;
  for (const [start, end] of spans) {
    if (start > covered) empty.push([Math.max(covered, fixed), Math.min(start, reach)]);
    covered = Math.max(covered, end);
  }
  const removed: Array<{ at: number; by: number }> = [];
  for (let index = empty.length - 1; index >= 0 && over > 0; index--) {
    const [start, end] = empty[index]!;
    if (end <= start) continue;
    const by = Math.min(over, end - start);
    removed.push({ at: end, by });
    over -= by;
  }
  const scale = (length - fixed) / (length - fixed + over);
  return (time) => {
    if (time <= fixed) return time;
    const closed = removed.reduce((value, gap) => (time >= gap.at - HAIR ? value - gap.by : value), time);
    return Math.round((fixed + (closed - fixed) * scale) * 1e9) / 1e9;
  };
}

/** The title's times brought into a scene `length` seconds long, along with the other titles shown on it. */
export function fitTitleTimes<T extends Times>(title: T, length: number, sceneTitles: readonly Times[] = [title]): T {
  const squeeze = titleTimeSqueeze(sceneTitles, length);
  if (squeeze === null) return title;
  const from = title.from === undefined ? undefined : squeeze(title.from);
  const to = title.to === undefined ? undefined : squeeze(title.to);
  if (from === title.from && to === title.to) return title;
  return { ...title, ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) };
}

/** The titles shown on the title's scene, the title last (hidden ones take no room). */
export const titlesOnScene = <T extends Pick<HandTitle, 'id' | 'scene' | 'hidden'>>(titles: readonly T[], title: T): T[] => [
  ...titles.filter((other) => other.scene === title.scene && other.id !== title.id && other.hidden !== true),
  title,
];

/**
 * The titles with those on `scenes` brought into their scene's whole length alongside the others shown there, as they
 * play: what the lane shows while one of them moves to or from those scenes. A title made to fit keeps an end.
 */
export function refitSceneTitles<T extends Pick<HandTitle, 'id' | 'scene' | 'hidden' | 'from' | 'to'>>(titles: readonly T[], parts: readonly TitlePart[], scenes: ReadonlySet<string>): T[] {
  return titles.map((title) => {
    const part = parts.find((each) => each.scene === title.scene);
    if (part === undefined || !scenes.has(title.scene) || title.hidden === true) return title;
    const whole = part.whole ?? part.own + part.nat;
    const fitted = fitTitleTimes(title, whole, titlesOnScene(titles, title));
    return fitted === title || fitted.to !== undefined ? fitted : { ...fitted, to: whole };
  });
}

/** A part of the film as the title times see it. */
export interface TitlePart {
  /** The scene it plays: its id, or `_<index>`. */
  scene: string;
  /** Where in its scene's own seconds the part begins (0 unless the scene is played from later on). */
  own: number;
  /** Its length in the scene's own seconds. */
  nat: number;
  /** Where it starts and how long it plays, in played seconds. */
  p0: number;
  dur: number;
  /** Its whole scene's length in its own seconds, when the part shows only some of it (trimmed or split). */
  whole?: number;
}

/**
 * The title times' parts from the film's parts (each named by id, or by place where it has none). `start` is where a
 * part begins in its scene's own seconds, when it is played from later on.
 */
export function titleParts(
  parts: ReadonlyArray<{ key: string | null; nat: number; p0: number; dur: number; start?: number; whole?: number; trim?: { was: number }; split?: { was: number } }>,
): TitlePart[] {
  return parts.map((part, index) => ({
    scene: sceneKeyOrIndex(part.key, index),
    own: part.start ?? 0,
    nat: part.nat,
    p0: part.p0,
    dur: part.dur,
    ...((part.whole ?? part.split?.was ?? part.trim?.was) !== undefined ? { whole: part.whole ?? part.split?.was ?? part.trim?.was } : {}),
  }));
}

/** Kept in hundredths. */
export const roundTitleTime = (seconds: number): number => Math.round(seconds * 100) / 100;
/** Shown in tenths. */
export const roundTitleTenths = (seconds: number): number => Math.round(seconds * 10) / 10;

const TINY = 1e-6;
const HAIR = 1e-9;

const firstOwn = (part: TitlePart): number => Math.min(part.own, MAX_HAND_TITLE_TIME);
const lastOwn = (part: TitlePart): number => Math.min(part.own + part.nat, MAX_HAND_TITLE_TIME);
const playedOf = (part: TitlePart, own: number): number => part.p0 + ((own - part.own) / Math.max(TINY, part.nat)) * part.dur;
const ownOf = (part: TitlePart, played: number): number => part.own + ((played - part.p0) / Math.max(TINY, part.dur)) * part.nat;

/** The first and last index of the run of parts of one scene that `index` is in. */
function runAround(parts: readonly TitlePart[], index: number): [number, number] {
  const scene = parts[index]!.scene;
  let first = index;
  let last = index;
  while (first > 0 && parts[first - 1]!.scene === scene) first--;
  while (last + 1 < parts.length && parts[last + 1]!.scene === scene) last++;
  return [first, last];
}

/** Where a run plays: from `lo` to `hi` played seconds, and the parts just before and after it (-1 or past the end when none). */
export function titleRunBounds(parts: readonly TitlePart[], index: number): { lo: number; hi: number; before: number; after: number } {
  const [first, last] = runAround(parts, index);
  return { lo: parts[first]!.p0, hi: parts[last]!.p0 + parts[last]!.dur, before: first - 1, after: last + 1 };
}

/** A run's clock from `index` to its end: its own seconds `lo`–`hi`, and each from the other. */
interface RunClock {
  lo: number;
  hi: number;
  played(own: number): number;
  ownAt(played: number): number;
}

function runClock(parts: readonly TitlePart[], index: number): RunClock {
  const run = parts.slice(index, runAround(parts, index)[1] + 1);
  const tail = run[run.length - 1]!;
  return {
    lo: firstOwn(run[0]!),
    hi: lastOwn(tail),
    played(own) {
      const part = run.find((each) => own < lastOwn(each) - HAIR) ?? tail;
      return playedOf(part, Math.max(own, firstOwn(part)));
    },
    ownAt(played) {
      return ownOf(run.find((each) => played < each.p0 + each.dur - HAIR) ?? tail, played);
    },
  };
}

const runStart = (parts: readonly TitlePart[], index: number): number => runAround(parts, index)[0];

/** Where the title shows as played: the part it starts in, and its start and end. `null` when it does not show. */
export function titleSpan(
  shown: Pick<HandTitle, 'scene' | 'from' | 'to'>,
  parts: readonly TitlePart[],
  sceneTitles: readonly Times[] = [shown],
): { part: number; at: number; end: number } | null {
  const places = parts.flatMap((part, index) => (part.scene === shown.scene ? [index] : [])).sort((a, b) => parts[a]!.own - parts[b]!.own);
  // A scene made shorter than its titles brings them in to end with it.
  const first = places[0] === undefined ? undefined : parts[places[0]];
  const title = first === undefined ? shown : fitTitleTimes(shown, first.whole ?? first.own + first.nat, sceneTitles);
  const from = title.from ?? 0;
  const index = places.find((each) => lastOwn(parts[each]!) - TINY > from);
  if (index === undefined) return null;
  const clock = runClock(parts, index);
  const start = Math.max(clock.lo, Math.min(from, clock.hi));
  const end = Math.min(clock.hi, title.to ?? Infinity);
  if (end - start < TINY) return null;
  return { part: index, at: clock.played(start), end: clock.played(end) };
}

/**
 * Where a title shown from `at` to `end` (played seconds) goes when its own scene has left the timeline: onto the run
 * of parts it overlaps most (the first, when none does), as near those played seconds as the run allows, keeping at
 * least {@link MIN_TITLE_SECONDS}.
 */
export function titleTimesOnParts(parts: readonly TitlePart[], at: number, end: number): TitleTimes {
  const overlap = (index: number): number => {
    const run = titleRunBounds(parts, index);
    return Math.min(end, run.hi) - Math.max(at, run.lo);
  };
  let best = 0;
  for (let index = 1; index < parts.length; index++) if (overlap(index) > overlap(best) + TINY) best = index;
  const { lo, hi } = titleRunBounds(parts, best);
  const clock = runClock(parts, runStart(parts, best));
  const shownFrom = at < hi ? at : hi - (end - at);
  const from = Math.max(clock.lo, Math.min(roundTitleTime(clock.ownAt(Math.max(lo, shownFrom))), roundTitleTime(clock.hi - MIN_TITLE_SECONDS)));
  const to = Math.min(clock.hi, Math.max(roundTitleTime(from + MIN_TITLE_SECONDS), roundTitleTime(clock.ownAt(Math.min(hi, end)))));
  return { scene: parts[best]!.scene, from, to };
}

/** A title's new place in time: its scene and its own seconds. */
export interface TitleTimes {
  scene: string;
  from?: number;
  to?: number;
}

export type TitleEdge = 'start' | 'end' | 'body';

/**
 * The title with its start, its end, or all of it (`body`) moved by `delta` played seconds. An edge stays within its
 * run and at least {@link MIN_TITLE_SECONDS} from the other; the body may land in another scene, keeping its length
 * (as that scene plays it). `null` when it does not show, or the move changes nothing.
 */
export function moveTitleTime(title: Pick<HandTitle, 'scene' | 'from' | 'to'>, parts: readonly TitlePart[], edge: TitleEdge, delta: number): TitleTimes | null {
  const span = titleSpan(title, parts);
  if (span === null) return null;
  const clock = runClock(parts, runStart(parts, span.part));
  const ownStart = clock.ownAt(span.at);
  const ownEnd = clock.ownAt(span.end);
  if (edge === 'start') {
    const from = Math.max(clock.lo, clock.ownAt(span.at + delta));
    return { scene: title.scene, from: roundTitleTime(Math.min(ownEnd - MIN_TITLE_SECONDS, from)), ...(title.to !== undefined ? { to: title.to } : {}) };
  }
  if (edge === 'end') {
    const to = Math.min(clock.hi, clock.ownAt(span.end + delta));
    return { scene: title.scene, ...(title.from !== undefined ? { from: title.from } : {}), to: roundTitleTime(Math.max(ownStart + MIN_TITLE_SECONDS, to)) };
  }
  const last = parts[parts.length - 1]!;
  const landing = Math.min(last.p0 + last.dur, Math.max(0, span.at + delta));
  let index = parts.length - 1;
  while (index > 0 && parts[index]!.p0 > landing + HAIR) index--;
  const part = parts[index]!;
  const there = runClock(parts, runStart(parts, index));
  const length = Math.max(MIN_TITLE_SECONDS, Math.min(((span.end - span.at) / Math.max(TINY, part.dur)) * part.nat, there.hi - there.lo));
  const from = Math.min(there.hi - length, Math.max(there.lo, there.ownAt(landing)));
  const same = (a: number, b: number): boolean => Math.abs(roundTitleTime(a) - roundTitleTime(b)) < HAIR;
  if (runStart(parts, index) === runStart(parts, span.part) && same(from, ownStart) && same(from + length, ownEnd)) return null;
  return { scene: part.scene, from: roundTitleTime(from), to: roundTitleTime(from + length) };
}

/** Times for a title added at played second `at` of `part`: from there (in whole hundredths), for {@link DEFAULT_TITLE_SECONDS}. */
export function newTitleTimes(part: TitlePart, at: number): { from: number; to: number } {
  const from = Math.max(firstOwn(part), Math.min(Math.floor(ownOf(part, at) * 100) / 100, roundTitleTime(lastOwn(part) - MIN_TITLE_SECONDS)));
  const to = Math.min(lastOwn(part), Math.max(from + MIN_TITLE_SECONDS, ownOf(part, playedOf(part, from) + DEFAULT_TITLE_SECONDS)));
  return { from, to: roundTitleTime(to) };
}

/** As far as a key moves a title's time: Home and End to the run's edge, Page keys a second, arrows a tenth (a second with Shift). */
export function titleKeyStep(key: string, big: boolean): number | null {
  const step = big ? 1 : 0.1;
  switch (key) {
    case 'Home':
      return -1e6;
    case 'End':
      return 1e6;
    case 'PageUp':
      return 1;
    case 'PageDown':
      return -1;
    case 'ArrowRight':
    case 'ArrowUp':
      return step;
    case 'ArrowLeft':
    case 'ArrowDown':
      return -step;
    default:
      return null;
  }
}
