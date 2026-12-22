import { visibleCaptionIndices, MIN_CAPTION_SECONDS } from '../video-clips/captions.ts';
import { laidPartIndex, laidSpan, planLaid, type LaidAssetKind, type LaidPart } from './laid-place.ts';
import { heardTakes, laidVoiceOn, type HeardTake } from './laid-takes.ts';
import { cleanLaidLines, isLaidTake, upsertLaidItem, MAX_LAID_LINES, MAX_LAID_LINE_CHARS, type LaidItem, type LaidRecord, type LaidWord } from './laid.ts';

/**
 * Captions that belong to laid things rather than to a scene: what a laid video says (its `said`) and what a person
 * said in a recorded take (its `words`). Each is edited as its own caption list, keyed `row:<id>` or `take:<id>`, and
 * shown on played time where the video shows or the take is heard.
 */

const TAKE_KEY = 'take:';
const ROW_KEY = 'row:';

export const takeCaptionsKey = (id: string): string => TAKE_KEY + id;
export const rowCaptionsKey = (id: string): string => ROW_KEY + id;
/** The take a captions key names, or null for any other key. */
export const takeOfCaptionsKey = (key: string): string | null => (key.startsWith(TAKE_KEY) ? key.slice(TAKE_KEY.length) : null);
/** The laid video a captions key names, or null for any other key. */
export const rowOfCaptionsKey = (key: string): string | null => (key.startsWith(ROW_KEY) ? key.slice(ROW_KEY.length) : null);

/** A cut line shorter than this on screen is left out: it would flash words already said. */
export const LEAST_CUT_LINE_SECONDS = 0.3;

/** A caption line on played time, and whose it is. */
export interface PlayedLaidLine {
  at: number;
  dur: number;
  text: string;
  lang?: string;
  /** Said by a laid video. */
  laid?: true;
  /** Said in a take. */
  take?: true;
}

/** Where a stretch of a file plays: the file's second `from` at played time `start`, until played time `end`. */
export interface FilePlace {
  start: number;
  end: number;
  from: number;
}

/**
 * A file's lines on played time inside `place`, at speed 1. A line the stretch begins inside shows what is left of it
 * only when that is long enough to read.
 */
export function placeFileLines(lines: readonly LaidWord[], place: FilePlace, most = MAX_LAID_LINES): Array<{ at: number; dur: number; text: string }> {
  const out: Array<{ at: number; dur: number; text: string }> = [];
  for (const line of lines) {
    if (out.length >= most) break;
    const at = Math.max(place.start, place.start + line.at - place.from);
    const to = Math.min(place.end, place.start + line.at - place.from + line.dur);
    if (!(to > at) || (line.at < place.from && to - at < LEAST_CUT_LINE_SECONDS)) continue;
    out.push({ at, dur: to - at, text: line.text.slice(0, MAX_LAID_LINE_CHARS) });
  }
  return out;
}

/** The words of the takes as they are heard, on played time: each take from where it is heard until the next. */
export function heardTakeLines(record: LaidRecord, parts: readonly LaidPart[]): PlayedLaidLine[] {
  return heardTakes(record, parts)
    .flatMap(({ item, start, end }) => placeFileLines(item.words ?? [], { start, end, from: item.from ?? 0 }).map((line): PlayedLaidLine => ({ ...line, take: true })))
    .slice(0, MAX_LAID_LINES);
}

/** What the laid videos that show say, on played time, in their language. */
export function laidVideoLines(shown: ReadonlyArray<{ item: LaidItem; start: number; end: number }>, lang: (tag: string) => string | null = (tag) => tag): PlayedLaidLine[] {
  return shown
    .flatMap(({ item, start, end }) => {
      if (item.kind !== 'video' || item.said === undefined) return [];
      const tag = item.lang === undefined ? null : lang(item.lang);
      return placeFileLines(item.said, { start, end, from: item.from ?? 0 }).map((line): PlayedLaidLine => ({ ...line, laid: true, ...(tag !== null ? { lang: tag } : {}) }));
    })
    .slice(0, MAX_LAID_LINES);
}

/** Where the agent's lines go unheard and unshown: under each heard take, while the agent's voice is off. */
export function takeHushSpans(record: LaidRecord, parts: readonly LaidPart[]): Array<{ at: number; dur: number }> {
  return laidVoiceOn(record, 'agent') ? [] : heardTakes(record, parts).map(({ start, end }) => ({ at: start, dur: end - start }));
}

/** The lines that overlap none of `spans`. */
export const clearOfSpans = <T extends { at: number; dur: number }>(lines: readonly T[], spans: ReadonlyArray<{ at: number; dur: number }>): T[] =>
  lines.filter((line) => !spans.some((span) => span.at < line.at + line.dur && span.at + span.dur > line.at));

/** The heard take at `t`: of those heard there, the one that began last. */
export function heardTakeAt(record: LaidRecord, parts: readonly LaidPart[], t: number): HeardTake | null {
  let found: HeardTake | null = null;
  for (const piece of heardTakes(record, parts)) if (piece.start <= t && t < piece.end && (found === null || piece.start >= found.start)) found = piece;
  return found;
}

/** A take's words as a caption list: the stretch of its file heard, and where that plays. */
export interface TakeCaptions {
  key: string;
  item: LaidItem;
  lines: LaidWord[];
  /** Seconds of the take's file heard. */
  span: { from: number; to: number };
  /** Played time where `span.from` is heard. */
  start: number;
}

const round3 = (seconds: number): number => Math.round(seconds * 1000) / 1000;

export function takeCaptions(piece: HeardTake): TakeCaptions {
  const from = piece.item.from ?? 0;
  const length = round3(piece.end - piece.start);
  return { key: takeCaptionsKey(piece.item.id), item: piece.item, lines: cleanLaidLines(piece.item.words ?? []) ?? [], span: { from, to: round3(from + length) }, start: piece.start };
}

/** The caption list of the take a key names while it is heard, or null. */
export function takeCaptionsOf(record: LaidRecord, parts: readonly LaidPart[], key: string): TakeCaptions | null {
  const id = takeOfCaptionsKey(key);
  const piece = id === null ? undefined : heardTakes(record, parts).find((each) => each.item.id === id);
  return piece === undefined ? null : takeCaptions(piece);
}

/** laid.json with take `id`'s words set (cleaned), or null when there is no such take or they cannot be kept. */
export function withTakeWords(record: LaidRecord, id: string, words: readonly LaidWord[]): LaidRecord | null {
  const item = record.items.find((each) => each.id === id && isLaidTake(each));
  const cleaned = item === undefined ? null : cleanLaidLines(words);
  return item === undefined || cleaned === null ? null : upsertLaidItem(record, { ...item, words: cleaned });
}

export const hasTakeWords = (record: LaidRecord): boolean => record.items.some((item) => isLaidTake(item) && (item.words ?? []).length > 0);

/** laid.json with every take's words cleared. */
export const withoutTakeWords = (record: LaidRecord): LaidRecord => ({
  ...record,
  items: record.items.map((item) => (isLaidTake(item) ? { ...item, words: [] } : item)),
});

/**
 * laid.json with captions on played time (the agent's script) copied as words onto each heard take that shows none,
 * at seconds of the take's file; null when no take took any.
 */
export function scriptOntoTakes(record: LaidRecord, parts: readonly LaidPart[], lines: ReadonlyArray<{ at: number; dur: number; text: string }>): LaidRecord | null {
  let out: LaidRecord | null = null;
  for (const piece of heardTakes(record, parts)) {
    if (heardTakeAt(record, parts, piece.start)?.item !== piece.item) continue;
    const own = takeCaptions(piece);
    if (visibleCaptionIndices(own.lines, own.span).length > 0) continue;
    const added = lines.flatMap((line) => {
      const at = Math.max(line.at, piece.start);
      const to = Math.min(line.at + line.dur, piece.end);
      return to - at < (line.at < piece.start ? MIN_CAPTION_SECONDS : 0.001) ? [] : [{ at: round3(at - piece.start + own.span.from), dur: round3(to - at), text: line.text }];
    });
    if (added.length === 0) continue;
    out = withTakeWords(out ?? record, piece.item.id, [...(piece.item.words ?? []), ...added]) ?? out;
  }
  return out;
}

/** Where a laid video starts on played time, or null when its scene is gone. */
export function laidVideoStart(item: LaidItem, parts: readonly LaidPart[]): number | null {
  return item.kind === 'video' ? (laidSpan(item, parts)?.start ?? null) : null;
}

/** Everything laid by hand says, on played time: the laid videos that show, then the heard takes. */
/**
 * The descriptions of what is laid over each scene, by part: an item with a description, not hidden, whose file is
 * of its kind and that is not left out for too many videos at once, under the scene it is laid on.
 */
export function laidDescriptionsByPart(record: LaidRecord, parts: readonly LaidPart[], assetKind: (name: string) => LaidAssetKind): string[][] {
  const out: string[][] = parts.map(() => []);
  const left = new Set(planLaid(record, parts, assetKind).leftOut.filter((each) => each.why !== 'scene').map((each) => each.id));
  for (const item of record.items) {
    if (item.desc === undefined || item.hidden === true || left.has(item.id)) continue;
    out[laidPartIndex(parts, item.scene)]?.push(item.desc);
  }
  return out;
}

export function laidSaidLines(record: LaidRecord, parts: readonly LaidPart[], assetKind: (name: string) => LaidAssetKind, lang?: (tag: string) => string | null): PlayedLaidLine[] {
  return [...laidVideoLines(planLaid(record, parts, assetKind).shown, lang), ...heardTakeLines(record, parts)];
}
