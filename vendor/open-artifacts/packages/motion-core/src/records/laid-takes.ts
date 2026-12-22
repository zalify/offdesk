import type { ClipSoundUse } from '../clip-sound.ts';
import type { PlaySeconds } from '../units.ts';
import { laidPartAt, laidSpan, roundLaid, type LaidPart, type LaidPlan, type PlacedLaid } from './laid-place.ts';
import { MAX_LAID_ITEMS, MIN_LAID_SECONDS, cleanLaidName, isLaidTake, newLaidId, resolveLaidItem, type LaidFace, type LaidItem, type LaidRecord, type LaidVoice, LAID_VOICES } from './laid.ts';

/**
 * Voiceover takes: a person's own voice recorded over the film, laid as sound items of a `voice-xxxxxx.mp4` file
 * (a camera video of them, or a tiny blank picture, with the voice). One take is laid as a piece per scene it
 * crosses; a later take cuts the ones under it. The record also says which voices are off (the agent's narration,
 * the person's takes) and what stretches of each take's file are no longer heard and still to be silenced.
 */

/** A face as the picture shows it: its centre and width, as fractions of the picture. */
export interface FaceSpot {
  x: number;
  y: number;
  w: number;
}

export type TakeSpan = { from: number; to: number };
export type FileSpan = [number, number];

/** A take recorded without the camera keeps a picture this many pixels square. */
export const TAKE_NO_VIDEO_SIZE = 16;
export const DEFAULT_TAKE_FACE: LaidFace = { x: 0.965, y: 0.93, size: 0.26 };
export const MIN_TAKE_SECONDS = 0.25;
const EDGE_SLOP = 0.02;
const NUDGE = 0.0001;
const OWED_PAD = 0.05;
const MOST_OWED_SECONDS = 600;

export function newTakeAssetName(taken: Iterable<string> = [], random: () => number = Math.random): string {
  const used = new Set(taken);
  for (;;) {
    const name = `voice-${Math.floor(random() * 36 ** 6).toString(36).padStart(6, '0')}.mp4`;
    if (!used.has(name)) return name;
  }
}

export const laidVoiceOn = (record: LaidRecord, voice: LaidVoice): boolean => record.voices?.[voice] !== 'off';

export function setLaidVoice(record: LaidRecord, voice: LaidVoice, on: boolean): LaidRecord {
  const off = LAID_VOICES.filter((each) => (each === voice ? !on : !laidVoiceOn(record, each)));
  const { voices: _voices, ...rest } = record;
  return off.length === 0 ? rest : { ...rest, voices: Object.fromEntries(off.map((each) => [each, 'off' as const])) };
}

const filmEnd = (parts: readonly LaidPart[]): number => {
  const last = parts.at(-1);
  return last === undefined ? 0 : last.start + last.dur;
};

/** The scene and seconds into it of a moment on the timeline. */
function anchorAt(parts: readonly LaidPart[], time: number): { scene: string; at: number } | null {
  const part = parts[laidPartAt(parts, time)];
  if (part === undefined) return null;
  return { scene: part.key, at: roundLaid(Math.max(0, Math.min(part.dur - MIN_LAID_SECONDS, time - part.start))) };
}

/** Where a take is heard: from its start to its end, or to the start of the next take heard after it. */
export function takeSpan(record: LaidRecord, parts: readonly LaidPart[], item: LaidItem): TakeSpan | null {
  const own = laidSpan(item, parts);
  if (own === null) return null;
  let to = Math.min(own.end, filmEnd(parts));
  const index = record.items.indexOf(item);
  for (const [at, other] of record.items.entries()) {
    if (other === item || !isLaidTake(other) || (other.level ?? 1) <= 0) continue;
    const span = laidSpan(other, parts);
    if (span === null) continue;
    // A take laid later at the same moment plays instead of this one.
    if (at > index && Math.abs(span.start - own.start) <= EDGE_SLOP) return null;
    if (span.start > own.start + EDGE_SLOP) to = Math.min(to, span.start);
  }
  return { from: own.start, to };
}

/** A take's words kept to the stretch of its file it plays. */
function trimWords(item: LaidItem): LaidItem {
  if (item.words === undefined) return item;
  const from = item.from ?? 0;
  return { ...item, words: item.words.filter((word) => word.at < from + item.dur && word.at + word.dur > from) };
}

/** The items whose takes lie outside `span`, and the pieces of those under it that reach out before or after it. */
export function cutTakesFrom(record: LaidRecord, parts: readonly LaidPart[], span: TakeSpan): { kept: LaidItem[]; ends: LaidItem[] } {
  const kept: LaidItem[] = [];
  const ends: LaidItem[] = [];
  const taken = record.items.map((item) => item.id);
  for (const item of record.items) {
    const plays = isLaidTake(item) ? takeSpan(record, parts, item) : null;
    if (plays === null || plays.to <= span.from + EDGE_SLOP || plays.from >= span.to - EDGE_SLOP) {
      kept.push(item);
      continue;
    }
    let head: LaidItem | null = null;
    if (span.from - plays.from >= MIN_LAID_SECONDS) {
      head = trimWords({ ...item, dur: roundLaid(span.from - plays.from) });
      ends.push(head);
    }
    if (plays.to - span.to >= MIN_LAID_SECONDS) {
      const start = parts.find((part) => Math.abs(part.start - span.to) < 0.001)?.start ?? span.to;
      const anchor = anchorAt(parts, start + NUDGE);
      if (anchor !== null) {
        const shift = start - plays.from;
        const id = head === null ? item.id : newLaidId(taken);
        taken.push(id);
        const tail: LaidItem = { ...item, id, ...anchor, dur: roundLaid(plays.to - start), from: roundLaid((item.from ?? 0) + shift) };
        if (anchor.scene !== item.scene) delete tail.name;
        ends.push(trimWords(tail));
      }
    }
  }
  return { kept, ends };
}

export const hasRoomForTake = (record: LaidRecord, parts: readonly LaidPart[], at: number): boolean =>
  cutTakesFrom(record, parts, { from: at, to: at + MIN_TAKE_SECONDS }).kept.length < MAX_LAID_ITEMS;

/**
 * The record with a take of `asset` over `span`: a piece for each scene it crosses (named after the scene), over
 * the takes it covers; `null` when it is too short or there is no room.
 */
export function laidWithTake(record: LaidRecord, parts: readonly LaidPart[], asset: string, span: TakeSpan, face?: LaidFace): LaidRecord | null {
  const to = Math.min(span.to, filmEnd(parts));
  const { kept, ends } = cutTakesFrom(record, parts, { from: span.from, to });
  if (to - span.from < MIN_TAKE_SECONDS || kept.length >= MAX_LAID_ITEMS) return null;
  const crossed = parts.filter((part) => Math.min(to, part.start + part.dur) - Math.max(span.from, part.start) >= MIN_TAKE_SECONDS);
  const starts = [span.from, ...crossed.slice(1).map((part) => part.start)];
  let items = [...kept, ...[...ends].sort((a, b) => b.dur - a.dur).slice(0, MAX_LAID_ITEMS - kept.length - 1)];
  const pieces = starts.length <= MAX_LAID_ITEMS - items.length ? starts : [span.from];
  for (const [index, at] of pieces.entries()) {
    const anchor = anchorAt(parts, at + NUDGE);
    if (anchor === null) return null;
    const name = cleanLaidName(crossed[index]?.label);
    const piece: LaidItem = {
      id: newLaidId(items.map((item) => item.id)),
      kind: 'sound',
      asset,
      ...(name !== undefined ? { name } : {}),
      ...anchor,
      dur: roundLaid((pieces[index + 1] ?? to) - at),
      ...(at > span.from ? { from: roundLaid(at - span.from) } : {}),
      ...(face !== undefined ? { face: { ...face } } : {}),
    };
    items = [...items, piece];
  }
  return { ...record, items };
}

/** Every take with a face shows it in one place: the first one stored, or the bottom right corner. */
export const laidTakeFace = (record: LaidRecord): LaidFace =>
  record.items.find((item) => item.face !== undefined)?.face ?? (record.faceShape === 'square' ? { ...DEFAULT_TAKE_FACE, shape: 'square' } : DEFAULT_TAKE_FACE);

/** Every take's face, and those recorded from now on, in a circle or a rounded square. */
export function withTakeFaceShape(record: LaidRecord, shape: 'circle' | 'square'): LaidRecord {
  const { faceShape: _was, ...rest } = record;
  const shaped = (face: LaidFace): LaidFace => {
    const { shape: _old, ...place } = face;
    return shape === 'square' ? { ...place, shape } : place;
  };
  return {
    ...rest,
    ...(shape === 'square' ? { faceShape: shape } : {}),
    items: record.items.map((item) => (item.face === undefined ? item : { ...item, face: shaped(item.face) })),
  };
}

export function withTakeFace(record: LaidRecord, face: LaidFace): LaidRecord {
  return { ...record, items: record.items.map((item) => (item.face === undefined ? item : { ...item, face: { ...face } })) };
}

/**
 * The takes `which` picks shown with `face`, or with no face (hidden) when it is left out. `shape` is the shape the
 * face had: the record keeps a square one for the takes shown again later, and for the next ones recorded.
 */
export function withTakeFacesSet(record: LaidRecord, which: (item: LaidItem) => boolean, face: LaidFace | undefined, shape: 'circle' | 'square'): LaidRecord {
  const { faceShape: _was, ...rest } = record;
  return {
    ...rest,
    ...((face?.shape ?? shape) === 'square' ? { faceShape: 'square' as const } : {}),
    items: record.items.map((item) => {
      if (!which(item)) return item;
      if (face !== undefined) return { ...item, face: { ...face } };
      const { face: _hidden, ...bare } = item;
      return bare;
    }),
  };
}

const unit = (value: number): number => Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000;

/**
 * A take's face is kept as where it sits in the room the frame leaves it (0 to 1 each way) and its size against the
 * frame's short side; on the stage it is a middle and a width, both as shares of the frame.
 */
export function faceSpotOf(face: LaidFace, frame: { width: number; height: number }): FaceSpot {
  const shortSide = Math.min(frame.width, frame.height);
  const across = clampShare(face.size * (shortSide / frame.width), 0.1, 0.75);
  const down = across * (frame.width / frame.height);
  const middleIn = (share: number, size: number): number => size / 2 + share * (1 - size);
  return { x: middleIn(face.x, across), y: middleIn(face.y, down), w: across };
}

export function faceOfSpot(spot: FaceSpot, frame: { width: number; height: number }): LaidFace {
  const down = spot.w * (frame.width / frame.height);
  const shareOf = (middle: number, size: number): number => unit((middle - size / 2) / (1 - size));
  const size = unit(spot.w * (frame.width / Math.min(frame.width, frame.height)));
  return { x: shareOf(spot.x, spot.w), y: down < 0.999 ? shareOf(spot.y, down) : 0.5, size: size < 0.1 ? 0.1 : size };
}

const clampShare = (value: number, least: number, most: number): number => (value > most ? most : value < least ? least : value);

/** A take's face goes on the one before when that one shows the same file, in the same place, carrying straight on. */
function runsOn(last: { item: { asset?: string; from: number; face?: LaidFace }; start: number; end: number }, take: { item: { asset?: string; from?: number }; start: number }, face: LaidFace): boolean {
  const before = last.item.face;
  const samePlace = before !== undefined && before.x === face.x && before.y === face.y && before.size === face.size;
  const meets = Math.abs(take.start - last.end) <= 0.005;
  const fileGoesOn = Math.abs(last.item.from + (last.end - last.start) - (take.item.from ?? 0)) <= 0.005;
  return last.item.asset === take.item.asset && samePlace && meets && fileGoesOn;
}

/** The takes' files heard nowhere: with the person's voice off, all of them. */
export const mutedTakeAssets = (record: LaidRecord): Set<string> =>
  new Set(laidVoiceOn(record, 'own') ? [] : record.items.filter(isLaidTake).map((item) => item.asset!));

/** Spans of a file with the stretches the items play from it taken out. */
export function subtractTakeSpans(items: readonly Pick<LaidItem, 'from' | 'dur'>[], spans: readonly FileSpan[]): FileSpan[] {
  let left: FileSpan[] = spans.map(([a, b]) => [a, b]);
  for (const { from = 0, dur } of items) {
    left = left.flatMap(([a, b]): FileSpan[] =>
      ([[a, Math.min(b, from)], [Math.max(a, from + dur), b]] as FileSpan[]).filter(([start, end]) => end - start > EDGE_SLOP),
    );
  }
  return left;
}

function joinSpans(spans: readonly FileSpan[]): FileSpan[] {
  const out: FileSpan[] = [];
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last !== undefined && from <= last[1] + EDGE_SLOP) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

/** What `owed` holds plus the record's own owed spans. */
export function withOwedSpans(owed: ReadonlyMap<string, readonly FileSpan[]>, record: LaidRecord): Map<string, FileSpan[]> {
  const out = new Map<string, FileSpan[]>([...owed].map(([asset, spans]) => [asset, [...spans]]));
  for (const [asset, spans] of Object.entries(record.owed ?? {})) out.set(asset, [...(out.get(asset) ?? []), ...spans]);
  return out;
}

/**
 * The stretches of each take's file no longer heard after `before` became `after`: what was owed and is still not
 * heard, and (when takes came or went) what a removed or shortened piece used to play.
 */
export function owedTakeSpans(owed: ReadonlyMap<string, readonly FileSpan[]>, before: LaidRecord, after: LaidRecord): Map<string, FileSpan[]> {
  const was = before.items.filter(isLaidTake);
  const now = after.items.filter(isLaidTake);
  const ids = (items: readonly LaidItem[]): string => items.map((item) => item.id).sort().join(',');
  const changed = ids(was) !== ids(now);
  const spansOf = (asset: string): FileSpan[] => {
    const wasOf = was.filter((item) => item.asset === asset);
    const nowOf = now.filter((item) => item.asset === asset);
    const lost = changed
      ? subtractTakeSpans(
          now.filter((item) => item.asset === asset || wasOf.some((old) => old.id === item.id)),
          wasOf.map(({ from = 0, dur }): FileSpan => [from, from + dur]),
        ).map(([from, to]): FileSpan => [Math.max(0, roundLaid(from - OWED_PAD)), Math.min(MOST_OWED_SECONDS, roundLaid(to + OWED_PAD))])
      : [];
    const joined = joinSpans([...subtractTakeSpans(wasOf, owed.get(asset) ?? []), ...lost]);
    return subtractTakeSpans(nowOf, joined).filter(([from, to]) => to - from > OWED_PAD + EDGE_SLOP);
  };
  const assets = new Set([...owed.keys(), ...was.map((item) => item.asset!)]);
  return new Map([...assets].map((asset): [string, FileSpan[]] => [asset, spansOf(asset)]).filter(([, spans]) => spans.length > 0));
}

/** The record with its owed spans set to `owed` (those of files it still lays). */
export function withOwed(record: LaidRecord, owed: ReadonlyMap<string, readonly FileSpan[]>): LaidRecord {
  const { owed: _owed, ...rest } = record;
  const laid = new Set(record.items.filter(isLaidTake).map((item) => item.asset!));
  const kept = [...owed].filter(([asset, spans]) => laid.has(asset) && spans.length > 0);
  return kept.length === 0 ? rest : { ...rest, owed: Object.fromEntries(kept.map(([asset, spans]) => [asset, spans.map(([a, b]): FileSpan => [a, b])])) };
}

/** The record with the items of `from` playing `to` instead, and no stretches of `from` owed. */
export function swapTakeFile(record: LaidRecord, from: string, to: string): LaidRecord {
  const owed = new Map(Object.entries(record.owed ?? {}).filter(([asset]) => asset !== from));
  return withOwed({ ...record, items: record.items.map((item) => (item.asset === from ? { ...item, asset: to } : item)) }, owed);
}

/** A heard take's piece on the timeline: where it plays, and from where in its file. */
export interface HeardTake {
  item: LaidItem;
  start: number;
  end: number;
}

/** The takes heard, in time order, each to where the next one starts; none with the person's voice off. */
export function heardTakes(record: LaidRecord, parts: readonly LaidPart[]): HeardTake[] {
  if (!laidVoiceOn(record, 'own')) return [];
  const heard: HeardTake[] = [];
  for (const item of record.items) {
    if (!isLaidTake(item) || (item.level ?? 1) <= 0) continue;
    const span = takeSpan(record, parts, item);
    if (span !== null && span.to - span.from > 0) heard.push({ item, start: span.from, end: span.to });
  }
  return heard.sort((a, b) => a.start - b.start);
}

/** The take heard at moment `t`: the last laid one whose span holds it. */
export function takeAt(record: LaidRecord, parts: readonly LaidPart[], t: number): LaidItem | null {
  const end = filmEnd(parts);
  const found = record.items.findLast((item) => {
    if (!isLaidTake(item) || (item.level ?? 1) <= 0) return false;
    const span = takeSpan(record, parts, item);
    return span !== null && t >= span.from - 1e-6 && (t < span.to || span.to >= end - 0.001);
  });
  return found ?? null;
}

/** Takes of one file that follow on, on the film and in the file, at one level, are one sound, so it plays without a seam. */
const TAKE_JOIN_SLOP = 0.005;

/** Whether `later` goes on where `earlier` stops, both on the film and in the take's file, as loud. */
function carriesOn(earlier: ClipSoundUse, later: ClipSoundUse): boolean {
  if (earlier.name !== later.name || earlier.level !== later.level) return false;
  const gapOnFilm = later.at - (earlier.at + earlier.dur);
  const gapInFile = later.second - (earlier.second + earlier.dur);
  return Math.abs(gapOnFilm) <= TAKE_JOIN_SLOP && Math.abs(gapInFile) <= TAKE_JOIN_SLOP;
}

function joinedTakes(heard: readonly HeardTake[]): ClipSoundUse[] {
  const uses: ClipSoundUse[] = [];
  for (const take of heard) {
    const use: ClipSoundUse = {
      name: take.item.asset!,
      level: take.item.level ?? 1,
      loop: false,
      at: roundLaid(take.start) as PlaySeconds,
      dur: roundLaid(take.end - take.start),
      second: take.item.from ?? 0,
      rate: 1,
      take: true,
    };
    const last = uses.findLast((each) => carriesOn(each, use));
    if (last === undefined) uses.push(use);
    else last.dur = roundLaid(use.at + use.dur - last.at);
  }
  return uses;
}

/**
 * The laid plan with the takes as they are heard: each take's sound to where the next take starts, none with the
 * person's voice off, and the faces of the takes heard in front of all else. Pieces that follow on, on the film and
 * in the file, are one face, so it plays on without a seek.
 */
export function planWithTakes(plan: LaidPlan, record: LaidRecord, parts: readonly LaidPart[]): LaidPlan {
  const takeFiles = new Set(record.items.filter(isLaidTake).map((item) => item.asset!));
  if (takeFiles.size === 0) return plan;
  const heard = heardTakes(record, parts);
  const sounds = [...plan.sounds.filter((use) => !takeFiles.has(use.name)), ...joinedTakes(heard)];
  const faces: PlacedLaid[] = [];
  for (const take of heard) {
    const face = take.item.face;
    if (face === undefined) continue;
    const last = faces.at(-1);
    if (last !== undefined && runsOn(last, take, face)) last.end = take.end;
    else faces.push({ item: { ...resolveLaidItem({ ...take.item, kind: 'video' }), level: 0, fit: 'cover', layer: 'front', face: { ...face } }, start: take.start, end: take.end });
  }
  return { ...plan, sounds, shown: [...faces.reverse(), ...plan.shown] };
}

/**
 * Where the agent's narration is not heard: nowhere while its voice is on; under the takes heard while it is off
 * and the person's own takes play; everywhere when it is off and no take is heard.
 */
export function narrationHush(record: LaidRecord, parts: readonly LaidPart[]): 'all' | [number, number][] | null {
  if (laidVoiceOn(record, 'agent')) return null;
  const heard = laidVoiceOn(record, 'own') && record.items.some(isLaidTake) ? heardTakes(record, parts) : [];
  return heard.length === 0 ? 'all' : heard.map((take): [number, number] => [take.start, take.end]);
}
