import { mergeEffects, semitoneRate } from './sound-edits.ts';
import type { ClipSoundUse } from '../clip-sound.ts';
import type { PlaySeconds } from '../units.ts';
import {
  LAID_BANDS,
  LAID_VOICES,
  MAX_LAID_ITEMS,
  resolveLaidItem,
  type ResolvedLaidItem,
  MAX_LAID_MUTES,
  MAX_LAID_SECONDS,
  MIN_LAID_SECONDS,
  MIN_LAID_BOX_SIDE,
  MAX_LAID_BOX_SIDE,
  cleanLaidName,
  isStillLaidKind,
  newLaidId,
  type LaidBox,
  type LaidItem,
  type LaidLayer,
  type LaidMute,
  type LaidPoint,
  type LaidRecord,
} from './laid.ts';
import { laidAtStackEnd, laidStack, laidStackPictures } from './laid-stack.ts';

/**
 * Where laid items fall on the timeline, and the pure changes the page makes to them. Times here are seconds of
 * the film as played, from its start.
 */

/** A scene of the timeline as laid items see it: its key (`laidSceneKey`), where it starts and how long it lasts. */
export interface LaidPart {
  key: string;
  start: number;
  dur: number;
  /** The scene's name as shown. */
  label?: string;
}

export interface LaidSpan {
  start: number;
  end: number;
  part: number;
}

/** An item that starts past its scene's end is pulled back to half a second before it. */
export const LAID_END_BACKOFF = 0.5;
/** On the last scene an item may start up to this little before the film's end and keep its own time. */
export const LAID_END_SLACK = 0.05;
/** Shorter than this on the timeline, an item is not shown. */
export const MIN_LAID_SHOWN = 0.05;
/** At least this share of a box stays on the picture when it is moved or resized. */
export const LAID_MIN_VISIBLE = 0.1;
/** Laid videos start this early, unseen, so their first frame is ready. */
export const LAID_VIDEO_LEAD = 1.5;
export const MAX_LAID_VIDEOS = 8;
export const MAX_LAID_VIDEOS_AT_ONCE = 2;

export const roundLaid = (value: number): number => Math.round(value * 1000) / 1000;
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export function laidPartIndex(parts: readonly LaidPart[], key: string): number {
  return parts.findIndex((part) => part.key === key);
}

/** Where the scenes end. */
export const laidPartsEnd = (parts: readonly LaidPart[]): number => {
  const last = parts.at(-1);
  return last === undefined ? 0 : last.start + last.dur;
};

/**
 * Where the item starts on the timeline (`null`: its scene is gone). One that starts past its scene's end is pulled
 * back into it, except on the last scene: there a video, or anything starting before the film's `end`, keeps its time.
 */
export function laidStart(item: Pick<LaidItem, 'scene' | 'at' | 'kind'>, parts: readonly LaidPart[], end: number = laidPartsEnd(parts)): number | null {
  const index = laidPartIndex(parts, item.scene);
  const part = parts[index];
  if (part === undefined) return null;
  const runsOn = index === parts.length - 1 && (item.kind === 'video' || part.start + item.at + LAID_END_SLACK <= end);
  return part.start + (item.at < part.dur || runsOn ? item.at : Math.max(0, part.dur - LAID_END_BACKOFF));
}

/**
 * Where the item plays on the timeline, or `null` when its scene is gone or nothing of it is left: from its start for
 * its length, over the scenes after its own, up to the film's `end` (by default the scenes' end).
 */
export function laidSpan(item: Pick<LaidItem, 'scene' | 'at' | 'dur' | 'kind'>, parts: readonly LaidPart[], end: number = laidPartsEnd(parts)): LaidSpan | null {
  const start = laidStart(item, parts, end);
  if (start === null) return null;
  const stop = Math.min(end, start + item.dur);
  return stop - start < MIN_LAID_SHOWN ? null : { start, end: stop, part: laidPartIndex(parts, item.scene) };
}

/**
 * Where the film ends with its laid videos: a video may run on past the scenes, up to the time limit, and the film
 * plays on to its end. With `isVideo`, only items whose file is a video count.
 */
export function laidFilmEnd(parts: readonly LaidPart[], items: readonly LaidItem[], isVideo?: (asset: string) => boolean): number {
  let end = laidPartsEnd(parts);
  for (const item of items) {
    if (item.kind !== 'video' || (isVideo !== undefined && (item.asset === undefined || !isVideo(item.asset)))) continue;
    const start = laidStart(item, parts);
    if (start === null || start + LAID_END_SLACK > MAX_LAID_SECONDS) continue;
    end = Math.max(end, Math.min(MAX_LAID_SECONDS, start + item.dur));
  }
  return end;
}

/** The latest an item may start: before the film's end, and a video before the end the other videos make. */
export function laidLatestStart(parts: readonly LaidPart[], items: readonly LaidItem[], item: LaidItem): number {
  if (item.kind !== 'video') return laidFilmEnd(parts, items) - MIN_LAID_SECONDS;
  const others = laidFilmEnd(parts, items.filter((other) => other.id !== item.id));
  return Math.max(0, laidStart(item, parts) ?? 0, Math.min(MAX_LAID_SECONDS - item.dur, others));
}

/** The scene holding `time` (the last one at the very end). */
export function laidPartAt(parts: readonly LaidPart[], time: number): number {
  if (parts.length === 0) return -1;
  for (let i = 0; i < parts.length; i += 1) if (time < parts[i]!.start + parts[i]!.dur) return i;
  return parts.length - 1;
}

/** The item moved to start at `time` (at most `latest`), on the scene there; it keeps its length. */
export function placeLaidAt<T extends LaidItem>(item: T, parts: readonly LaidPart[], time: number, latest: number = laidPartsEnd(parts) - MIN_LAID_SECONDS): T {
  const anchor = laidAnchorAt(parts, clamp(time, 0, Math.max(0, latest)));
  return anchor === null ? item : { ...item, ...anchor };
}

/** The scene and its own second at a time of the timeline; on the last scene the time may run on past its end. */
function laidAnchorAt(parts: readonly LaidPart[], time: number): { scene: string; at: number } | null {
  if (parts.length === 0) return null;
  let index = parts.findIndex((part) => time < part.start + part.dur - 0.0005);
  if (index < 0) index = parts.length - 1;
  const part = parts[index]!;
  const runsOn = index === parts.length - 1;
  return { scene: part.key, at: roundLaid(clamp(time - part.start, 0, Math.min(MAX_LAID_SECONDS, runsOn ? MAX_LAID_SECONDS : part.dur))) };
}

/** The longest the item may last: what is left of its file after where it starts in it, else 300 s. */
export function laidDurationLimit(item: LaidItem, fileLength?: number): number {
  const left =
    !isStillLaidKind(item.kind) && fileLength !== undefined && fileLength > 0
      ? Math.max(MIN_LAID_SECONDS, (fileLength - (item.from ?? 0)) / semitoneRate(item.pitch))
      : MAX_LAID_SECONDS;
  return Math.min(MAX_LAID_SECONDS, left);
}

export function setLaidDuration<T extends LaidItem>(item: T, dur: number, fileLength?: number): T {
  return { ...item, dur: roundLaid(clamp(dur, MIN_LAID_SECONDS, laidDurationLimit(item, fileLength))) };
}

/**
 * The item's start moved to `time` on its own scene while its end stays: it grows or shrinks from the front. A
 * video or sound keeps each moment where it was, so where it starts in its file moves too (never before 0).
 */
export function moveLaidStart<T extends LaidItem>(item: T, parts: readonly LaidPart[], time: number, end: number = laidPartsEnd(parts)): T {
  const start = laidStart(item, parts, end);
  if (start === null) return item;
  const from = item.from ?? 0;
  const rate = semitoneRate(item.pitch);
  const earliest = isStillLaidKind(item.kind) ? -Infinity : start - from / rate;
  const wanted = clamp(time, Math.max(0, earliest, start + item.dur - MAX_LAID_SECONDS), start + item.dur - MIN_LAID_SECONDS);
  const placed = placeLaidAt(item, parts, wanted, item.kind === 'video' ? wanted : end - MIN_LAID_SECONDS);
  const moved = (laidStart(placed, parts, end) ?? wanted) - start;
  const next: T = { ...placed, dur: roundLaid(Math.min(MAX_LAID_SECONDS, item.dur - moved)) };
  if (!isStillLaidKind(item.kind)) next.from = roundLaid(Math.min(MAX_LAID_SECONDS, Math.max(0, from + moved * rate)));
  return next;
}

export function setLaidFrom<T extends LaidItem>(item: T, from: number, fileLength?: number): T {
  const most =
    fileLength !== undefined && fileLength > 0 ? Math.max(0, fileLength - MIN_LAID_SECONDS * semitoneRate(item.pitch)) : Number.MAX_SAFE_INTEGER;
  return { ...item, from: roundLaid(clamp(from, 0, most)) };
}

export function setLaidLevel<T extends LaidItem>(item: T, level: number): T {
  return { ...item, level: Math.round(clamp(level, 0, 1) * 100) / 100 };
}

/** The box kept to its allowed sizes, with at least a tenth of it on the picture each way. */
/** Where a box `side` long may start along its axis, as `clampLaidBox` keeps it: a tenth of it always on the picture. */
export function laidPositionRange(side: number): [number, number] {
  const keep = Math.min(side, LAID_MIN_VISIBLE * side + 0.0001);
  return [Math.max(-1, keep - side), Math.min(1 - keep, 1 - 0.0001)];
}

export function clampLaidBox(box: LaidBox): LaidBox {
  const w = clamp(box.w, MIN_LAID_BOX_SIDE, MAX_LAID_BOX_SIDE);
  const h = clamp(box.h, MIN_LAID_BOX_SIDE, MAX_LAID_BOX_SIDE);
  const keepX = Math.min(w, LAID_MIN_VISIBLE * w + 0.0001);
  const keepY = Math.min(h, LAID_MIN_VISIBLE * h + 0.0001);
  const x = clamp(box.x, Math.max(-1, keepX - w), Math.min(1 - keepX, 1 - 0.0001));
  const y = clamp(box.y, Math.max(-1, keepY - h), Math.min(1 - keepY, 1 - 0.0001));
  const r = (value: number): number => Math.round(value * 10000) / 10000;
  return { x: r(x), y: r(y), w: r(w), h: r(h) };
}

/** The ids in the order they are drawn, topmost first: the stack's rows, else the front layer over the back, each in record order. */
export function laidPictureOrder(items: readonly LaidItem[], stack?: readonly (readonly string[])[]): string[] {
  return laidStackPictures({ items: [...items], mutes: [], ...(stack !== undefined ? { stack: stack.map((row) => [...row]) } : {}) }).map((item) => item.id);
}

export function setLaidLayer(record: LaidRecord, id: string, layer: LaidLayer): LaidRecord {
  const index = record.items.findIndex((entry) => entry.id === id);
  const item = record.items[index];
  if (item === undefined || item.kind === 'sound') return record;
  // The back layer is the one an item is on when it names none.
  const placed: LaidItem = { ...item };
  if (layer === 'front') placed.layer = 'front';
  else delete placed.layer;
  const others = [...record.items.slice(0, index), ...record.items.slice(index + 1)];
  // Brought to the front it is drawn over everything; sent to the back, under everything.
  const moved: LaidRecord = { ...record, items: layer === 'front' ? [placed, ...others] : [...others, placed] };
  if (record.stack === undefined) return moved;
  // Rows of its own: it becomes the top or the bottom one.
  const rows = laidStack({ ...record, items: others }).rows;
  return { ...moved, stack: layer === 'front' ? [[id], ...rows] : [...rows, [id]] };
}

/**
 * Whether Bring to front (`front`) or Send to back (`back`) would change nothing: the item is alone on the top or
 * bottom row already, given the titles' ids (their rows count).
 */
export function laidAtEdge(record: LaidRecord, id: string, edge: LaidLayer, titles: readonly string[] = []): boolean {
  const item = record.items.find((entry) => entry.id === id);
  if (item === undefined || item.kind === 'sound') return true;
  return laidAtStackEnd(record, item, edge, titles);
}

/**
 * The item one step up (`-1`) or down (`1`) in the drawing order. Past the top of the back layer it joins the front
 * layer at its bottom, and past the bottom of the front layer the back layer at its top.
 */
export function moveLaidInOrder(record: LaidRecord, id: string, step: -1 | 1): LaidRecord {
  const order = laidPictureOrder(record.items, record.stack);
  const at = order.indexOf(id);
  const target = at + step;
  if (at < 0) return record;
  const self = record.items.find((entry) => entry.id === id)!;
  // Past the very top or bottom: only a move to the other layer is left, when there is one.
  if (target < 0 || target >= order.length) {
    const toFront = step === -1;
    if ((self.layer === 'front') === toFront) return record;
    return setLaidLayer(record, id, toFront ? 'front' : 'back');
  }
  const byId = new Map(record.items.map((item) => [item.id, item]));
  const item = byId.get(id)!;
  const other = byId.get(order[target]!)!;
  const front = (entry: LaidItem): boolean => entry.layer === 'front';
  if (front(item) !== front(other)) {
    const moved: LaidItem = { ...item };
    if (front(other)) moved.layer = 'front';
    else delete moved.layer;
    byId.set(id, moved);
  } else {
    [order[at], order[target]] = [order[target]!, order[at]!];
  }
  const shown = order.map((key) => byId.get(key)!);
  const ordered = [...shown.filter(front), ...shown.filter((entry) => !front(entry))];
  const sounds = record.items.filter((entry) => entry.kind === 'sound');
  return { ...record, items: [...ordered, ...sounds] };
}

/** Whether two items play at the same time somewhere on the timeline (which ends at `end`). */
export function laidItemsOverlap(parts: readonly LaidPart[], a: LaidItem, b: LaidItem, end?: number): boolean {
  const one = laidSpan(a, parts, end);
  const two = laidSpan(b, parts, end);
  return one !== null && two !== null && one.start < two.end - 0.001 && two.start < one.end - 0.001;
}

/**
 * The picture order (topmost first) as one item's Up and Down keys see it: a shape steps past only the shapes it
 * plays at the same time as; anything else steps past everything.
 */
export function laidOverlapping(record: LaidRecord, parts: readonly LaidPart[], item: LaidItem): LaidItem[] {
  const byId = new Map(record.items.map((entry) => [entry.id, entry]));
  return laidPictureOrder(record.items, record.stack)
    .map((id) => byId.get(id)!)
    .filter((other) => other.id === item.id || item.kind !== 'shape' || other.kind !== 'shape' || laidItemsOverlap(parts, item, other));
}

/**
 * How far the item at `index` of `order` may go: steps up (negative) and down (positive). One more step past the
 * last of a layer moves an item to the other layer.
 */
export function laidOrderRange(order: readonly LaidItem[], index: number): [number, number] {
  const item = order[index];
  if (item === undefined) return [0, 0];
  return item.layer === 'front' ? [-index, order.length - index] : [-(index + 1), order.length - 1 - index];
}

/** A shape moved one place up (`-1`) or down (`1`), past the shapes of its layer it never plays alongside. */
export function moveLaidShapeInOrder(record: LaidRecord, parts: readonly LaidPart[], id: string, step: -1 | 1): LaidRecord {
  let now = record;
  for (;;) {
    const byId = new Map(now.items.map((entry) => [entry.id, entry]));
    const order = laidPictureOrder(now.items, now.stack);
    const at = order.indexOf(id);
    const item = byId.get(id);
    const next = byId.get(order[at + step] ?? '');
    const moved = moveLaidInOrder(now, id, step);
    if (moved === now) return record;
    const skips = item?.kind === 'shape' && next?.kind === 'shape' && (item.layer === 'front') === (next.layer === 'front') && !laidItemsOverlap(parts, item, next);
    if (!skips) return moved;
    now = moved;
  }
}

/** The item `by` places up (negative) or down in the picture order, a place at a time. */
export function reorderLaidBy(record: LaidRecord, parts: readonly LaidPart[], id: string, by: number): LaidRecord {
  let now = record;
  for (let i = 0; i < Math.abs(by); i += 1) now = moveLaidShapeInOrder(now, parts, id, by < 0 ? -1 : 1);
  return now;
}

/** The pictures and shapes whose scene is no longer on the timeline (cut, or hidden). */
export const laidItemsOffTimeline = (record: LaidRecord, parts: readonly LaidPart[]): LaidItem[] =>
  record.items.filter((item) => item.kind !== 'sound' && laidPartIndex(parts, item.scene) < 0);

/** Why a laid video does not play: past the most in all (`most`), or one too many at once (`atOnce`). */
export type LaidVideoOutWhy = 'most' | 'atOnce';

/** The items a scene's laid videos leave out: past eight in all, or a third at once (front ones are kept first). */
export const laidVideosLeftOut = (items: readonly LaidItem[], parts: readonly LaidPart[], isVideo?: (asset: string) => boolean): Set<string> =>
  new Set(laidVideosLeftOutWhy(items, parts, isVideo).keys());

/** The laid videos left out, each with why. Hidden ones take no place; the film runs to the end its videos make. */
export function laidVideosLeftOutWhy(items: readonly LaidItem[], parts: readonly LaidPart[], isVideo?: (asset: string) => boolean): Map<string, LaidVideoOutWhy> {
  const out = new Map<string, LaidVideoOutWhy>();
  const end = laidFilmEnd(parts, items, isVideo);
  const videos = items
    .filter((item) => item.kind === 'video' && item.hidden !== true)
    .map((item) => ({ item, span: laidSpan(item, parts, end) }))
    .filter((entry): entry is { item: LaidItem; span: LaidSpan } => entry.span !== null);
  const ranked = [...videos.filter((entry) => entry.item.layer === 'front'), ...videos.filter((entry) => entry.item.layer !== 'front')];
  const kept: LaidSpan[] = [];
  for (const { item, span } of ranked) {
    const lead = Math.max(0, span.start - LAID_VIDEO_LEAD);
    const overlapping = kept.filter((other) => Math.max(0, other.start - LAID_VIDEO_LEAD) < span.end && lead < other.end);
    if (kept.length >= MAX_LAID_VIDEOS || atOnce(overlapping, lead, span.end) >= MAX_LAID_VIDEOS_AT_ONCE) {
      out.set(item.id, kept.length >= MAX_LAID_VIDEOS ? 'most' : 'atOnce');
      continue;
    }
    kept.push(span);
  }
  return out;
}

// The most of `spans` that play at one moment between `from` and `to`.
function atOnce(spans: readonly LaidSpan[], from: number, to: number): number {
  const moments = [from, ...spans.map((span) => Math.max(from, span.start - LAID_VIDEO_LEAD))].filter((time) => time < to);
  let most = 0;
  for (const time of moments) {
    const count = spans.filter((span) => span.start - LAID_VIDEO_LEAD <= time && time < span.end).length;
    most = Math.max(most, count);
  }
  return most;
}

/** Whether a record has room for one more item. */
export const laidHasRoom = (record: LaidRecord): boolean => record.items.length < MAX_LAID_ITEMS;

const muteKey = (mute: LaidMute): string => `${mute.scene}\n${mute.asset}`;
const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Our change (`base` → `mine`) made again on `theirs`, which the page holds now. Items are matched by id: one we
 * changed takes our version, one we added is added, one we deleted is deleted; everything else stays as theirs.
 */
/**
 * When our change was a new drawing order and nobody reordered since, the merged items take our order; items
 * that are not in it keep their places.
 */
function keepOrderOf(base: LaidRecord, mine: LaidRecord, items: LaidItem[]): LaidItem[] {
  const ids = new Set(items.map((item) => item.id));
  const shared = (record: LaidRecord): string[] => record.items.map((item) => item.id).filter((id) => ids.has(id));
  const was = shared(base);
  const want = shared(mine);
  const sameIds = (a: string[], b: string[]): boolean => a.length === b.length && a.every((id) => b.includes(id));
  if (want.join('\n') === was.join('\n') || !sameIds(want, was)) return items;
  const now = items.map((item) => item.id).filter((id) => was.includes(id));
  if (now.join('\n') !== was.join('\n')) return items;
  const queue = want.map((id) => items.find((item) => item.id === id)).filter((item): item is LaidItem => item !== undefined);
  return items.map((item) => (was.includes(item.id) ? (queue.shift() ?? item) : item));
}

export function mergeLaid(base: LaidRecord, mine: LaidRecord, theirs: LaidRecord): LaidRecord {
  const baseById = new Map(base.items.map((item) => [item.id, item]));
  const mineById = new Map(mine.items.map((item) => [item.id, item]));
  let items = theirs.items.flatMap((item) => {
    const was = baseById.get(item.id);
    const now = mineById.get(item.id);
    if (was !== undefined && now === undefined) return [];
    if (was !== undefined && now !== undefined && !sameJson(was, now)) return [now];
    return [item];
  });
  const theirIds = new Set(theirs.items.map((item) => item.id));
  const added = mine.items.filter((item) => !baseById.has(item.id) && !theirIds.has(item.id));
  items = keepOrderOf(base, mine, [...added, ...items]).slice(0, MAX_LAID_ITEMS);
  const baseMutes = new Set(base.mutes.map(muteKey));
  const mineMutes = new Set(mine.mutes.map(muteKey));
  const mutes = theirs.mutes.filter((mute) => !(baseMutes.has(muteKey(mute)) && !mineMutes.has(muteKey(mute))));
  const kept = new Set(mutes.map(muteKey));
  for (const mute of mine.mutes) if (!baseMutes.has(muteKey(mute)) && !kept.has(muteKey(mute))) mutes.push(mute);
  const merged: LaidRecord = { ...theirs, items, mutes: mutes.slice(0, MAX_LAID_MUTES) };
  // A voice we turned on or off, and owed spans we changed, follow our change; the rest stay as theirs.
  const off = LAID_VOICES.filter((voice) => ((base.voices?.[voice] === 'off') !== (mine.voices?.[voice] === 'off') ? mine : theirs).voices?.[voice] === 'off');
  delete merged.voices;
  if (off.length > 0) merged.voices = Object.fromEntries(off.map((voice) => [voice, 'off' as const]));
  const owed = sameJson(base.owed ?? null, mine.owed ?? null) ? theirs.owed : mine.owed;
  delete merged.owed;
  if (owed !== undefined) merged.owed = owed;
  const fx = mergeEffects(base.fx, mine.fx, theirs.fx);
  if (fx.length) merged.fx = fx;
  else delete merged.fx;
  // Merge a paragraph at a time. An undo must not discard an edit to another scene or
  // replace a newer draft someone else wrote in the meantime.
  const script = new Map(Object.entries(theirs.script ?? {}));
  const original = new Map(Object.entries(base.script ?? {}));
  const edited = new Map(Object.entries(mine.script ?? {}));
  for (const key of new Set([...original.keys(), ...edited.keys()])) {
    if (script.get(key) !== original.get(key)) continue;
    const text = edited.get(key);
    if (text === undefined) script.delete(key);
    else script.set(key, text);
  }
  if (script.size) merged.script = Object.fromEntries(script);
  else delete merged.script;
  if (base.captions?.off === theirs.captions?.off) {
    if (mine.captions) merged.captions = mine.captions;
    else delete merged.captions;
  }
  // So do the music and the effects.
  for (const band of LAID_BANDS) {
    const kept = sameJson(base[band] ?? null, mine[band] ?? null) ? theirs[band] : mine[band];
    delete merged[band];
    if (kept !== undefined) merged[band] = kept;
  }
  return merged;
}

/** The assets any item or mute still uses. */
export function laidAssets(record: LaidRecord): Set<string> {
  const used = new Set<string>();
  for (const item of record.items) if (item.asset !== undefined) used.add(item.asset);
  for (const mute of record.mutes) used.add(mute.asset);
  return used;
}

/** A scene's clip sound as the sound rows see it. */
export interface ClipSoundSource {
  /** The scene's key. */
  scene: string;
  asset: string;
  /** The scene's name as shown. */
  label: string;
  /** Seconds from the scene's start where the clip's sound starts, and how long it is heard. */
  at: number;
  dur: number;
  /** Where in the file it starts. */
  from: number;
  level: number;
}

export type DetachBlocker = 'speed' | 'loop' | 'room' | 'detached';

/** Why the clip's sound cannot be split off, or `null` when it can. */
export function detachSoundBlocker(record: LaidRecord, source: ClipSoundSource, clip: { rate: number; loop: boolean }): DetachBlocker | null {
  if (record.mutes.some((mute) => mute.scene === source.scene && mute.asset === source.asset)) return 'detached';
  if (Math.abs(clip.rate - 1) > 1e-6) return 'speed';
  if (clip.loop) return 'loop';
  if (record.items.length >= MAX_LAID_ITEMS || record.mutes.length >= MAX_LAID_MUTES) return 'room';
  return null;
}

/** The clip's sound moved to its own row: a sound item where it played, and the clip silenced in its scene. */
export function detachClipSound(record: LaidRecord, source: ClipSoundSource, random?: () => number): { record: LaidRecord; id: string } {
  const id = newLaidId(
    record.items.map((item) => item.id),
    random,
  );
  const name = cleanLaidName(source.label);
  const item: LaidItem = {
    id,
    kind: 'sound',
    asset: source.asset,
    ...(name !== undefined ? { name } : {}),
    scene: source.scene,
    at: roundLaid(clamp(source.at, 0, MAX_LAID_SECONDS)),
    dur: roundLaid(clamp(source.dur, MIN_LAID_SECONDS, MAX_LAID_SECONDS)),
    from: roundLaid(Math.max(0, source.from)),
    level: Math.round(clamp(source.level, 0, 1) * 100) / 100,
    of: source.scene,
  };
  const mutes = record.mutes.some((mute) => mute.scene === source.scene && mute.asset === source.asset)
    ? record.mutes
    : [...record.mutes, { scene: source.scene, asset: source.asset }];
  return { record: { ...record, items: [...record.items, item], mutes }, id };
}

/**
 * A split-off sound put back on its clip: the sound item goes and the clip is heard again. When that scene is gone,
 * the nearest silent laid video of the same file gets the sound's loudness instead.
 */
export function restoreDetachedSound(record: LaidRecord, id: string, parts: readonly LaidPart[]): LaidRecord {
  const item = record.items.find((entry) => entry.id === id);
  if (item === undefined || item.kind !== 'sound' || item.of === undefined) return record;
  const scene = item.of;
  const items = record.items.filter((entry) => entry.id !== id);
  const mutes = record.mutes.filter((mute) => !(mute.scene === scene && mute.asset === item.asset));
  if (laidPartIndex(parts, scene) >= 0) return { ...record, items, mutes };
  const span = laidSpan(item, parts);
  const at = span?.start ?? 0;
  const silent = items
    .filter((entry) => entry.kind === 'video' && entry.asset === item.asset && (entry.level ?? 1) === 0)
    .map((entry) => ({ entry, span: laidSpan(entry, parts) }))
    .sort((a, b) => Math.abs((a.span?.start ?? Infinity) - at) - Math.abs((b.span?.start ?? Infinity) - at))[0];
  const level = item.level ?? 1;
  return {
    ...record,
    items: silent === undefined ? items : items.map((entry) => (entry === silent.entry ? { ...entry, level } : entry)),
    mutes,
  };
}

/** What kind of file an asset is, by its mime: a picture, a video, a sound, or none the layers can use. */
export type LaidAssetKind = 'image' | 'video' | 'audio' | null;

export const laidAssetKind = (mime: string | null | undefined): LaidAssetKind =>
  mime == null ? null : mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : null;

/** An item as the stage lays it: where it plays on the timeline, with its look filled in. */
export interface PlacedLaid {
  item: ResolvedLaidItem;
  start: number;
  end: number;
}

export type LaidLeftOutReason = 'asset' | 'scene' | 'videos';

export interface LaidPlan {
  /** Pictures and shapes, topmost first. */
  shown: PlacedLaid[];
  /** The sounds laid items play, on the play clock. */
  sounds: ClipSoundUse[];
  leftOut: { id: string; why: LaidLeftOutReason }[];
  /** Where the film ends with its laid videos: past the scenes when one runs on. */
  end: number;
}

const fitsAsset = (item: LaidItem, kind: LaidAssetKind): boolean =>
  item.kind === 'shape' || (item.kind === 'photo' ? kind === 'image' : item.kind === 'video' ? kind === 'video' : kind === 'video' || kind === 'audio');

/** How the stage lays a record over the film: what shows when, what plays, and what is left out and why. */
export function planLaid(record: LaidRecord, parts: readonly LaidPart[], assetKind: (name: string) => LaidAssetKind): LaidPlan {
  const leftOut: LaidPlan['leftOut'] = [];
  const isVideo = (name: string): boolean => assetKind(name) === 'video';
  const end = laidFilmEnd(parts, record.items, isVideo);
  const placed: PlacedLaid[] = [];
  const usable: LaidItem[] = [];
  for (const item of record.items) {
    if (!fitsAsset(item, item.asset === undefined ? null : assetKind(item.asset))) {
      leftOut.push({ id: item.id, why: 'asset' });
      continue;
    }
    const span = laidSpan(item, parts, end);
    if (span === null) {
      leftOut.push({ id: item.id, why: 'scene' });
      continue;
    }
    usable.push(item);
    placed.push({ item: resolveLaidItem(item), start: span.start, end: span.end });
  }
  const tooMany = laidVideosLeftOut(usable, parts, isVideo);
  for (const id of tooMany) leftOut.push({ id, why: 'videos' });
  const kept = placed.filter((entry) => !tooMany.has(entry.item.id));
  const sounds: ClipSoundUse[] = kept
    .filter((entry) => (entry.item.kind === 'video' || entry.item.kind === 'sound') && entry.item.level > 0 && entry.item.asset !== undefined)
    .map((entry) => ({
      name: entry.item.asset!,
      level: entry.item.level,
      loop: false,
      at: roundLaid(entry.start) as PlaySeconds,
      dur: roundLaid(entry.end - entry.start),
      second: entry.item.from,
      rate: semitoneRate(entry.item.pitch),
      ...(entry.item.pitch ? { pitch: entry.item.pitch } : {}),
    }));
  const order = laidPictureOrder(kept.map((entry) => entry.item), record.stack);
  const byId = new Map(kept.map((entry) => [entry.item.id, entry]));
  return { shown: order.map((id) => byId.get(id)!), sounds, leftOut, end };
}

/**
 * The film's own clip sound with the record's mutes applied, and the laid sounds joined to it. A use is silenced
 * when it starts in a scene that mutes its file; a laid sound that plays the very same seconds as a clip at the very
 * same moment is heard once.
 */
export function soundWithLaid(clips: readonly ClipSoundUse[], record: LaidRecord, parts: readonly LaidPart[], laid: readonly ClipSoundUse[]): ClipSoundUse[] {
  const muted = (use: ClipSoundUse): boolean => {
    const part = parts[laidPartAt(parts, use.at + 1e-6)];
    return part !== undefined && record.mutes.some((mute) => mute.scene === part.key && mute.asset === use.name);
  };
  const out = clips.filter((use) => !muted(use));
  for (const use of laid) {
    const twin = out.some((other) => other.name === use.name && Math.abs(other.at - use.at) < 1e-3 && Math.abs(other.second - use.second) < 1e-3 && other.rate === use.rate);
    if (!twin) out.push(use);
  }
  return out;
}

/** A point on the picture, as fractions of its width and height. */
export interface LaidXY {
  x: number;
  y: number;
}

/** Where a line's two ends are on the picture. */
export function laidLineEnds(box: LaidBox, points: readonly [LaidPoint, LaidPoint]): [LaidXY, LaidXY] {
  const at = (point: LaidPoint): LaidXY => ({
    x: box.x + (point.includes('w') ? 0 : point.includes('e') ? box.w : box.w / 2),
    y: box.y + (point.includes('n') ? 0 : point.includes('s') ? box.h : box.h / 2),
  });
  return [at(points[0]), at(points[1])];
}

/**
 * The box and points of a line from `a` to `b`: the box spans the two ends (at least its smallest side each way), and
 * each end is the edge point nearest it. A line nearly level or upright runs along the box's middle.
 */
export function laidLineFrom(a: LaidXY, b: LaidXY): { box: LaidBox; points: [LaidPoint, LaidPoint] } {
  const level = Math.abs(a.y - b.y) < MIN_LAID_BOX_SIDE;
  const upright = Math.abs(a.x - b.x) < MIN_LAID_BOX_SIDE;
  const w = Math.max(MIN_LAID_BOX_SIDE, Math.abs(a.x - b.x));
  const h = Math.max(MIN_LAID_BOX_SIDE, Math.abs(a.y - b.y));
  const x = upright ? (a.x + b.x) / 2 - w / 2 : Math.min(a.x, b.x);
  const y = level ? (a.y + b.y) / 2 - h / 2 : Math.min(a.y, b.y);
  const name = (p: LaidXY, q: LaidXY): LaidPoint => {
    const v = level ? '' : p.y < q.y ? 'n' : 's';
    const u = upright ? '' : p.x < q.x ? 'w' : 'e';
    return `${v}${u}` as LaidPoint;
  };
  if (level && upright) return { box: clampLaidBox({ x, y, w, h }), points: ['w', 'e'] };
  return { box: clampLaidBox({ x, y, w, h }), points: [name(a, b), name(b, a)] };
}

/**
 * A line or arrow with one end (`start` or `end`) moved to `point` on the picture, the other end staying. An end is
 * kept on the picture; one dropped on the other end changes nothing.
 */
export function moveLaidLineEnd(item: LaidItem, which: 'start' | 'end', point: LaidXY): LaidItem {
  const box = item.box ?? { x: 0, y: 0, w: 1, h: 1 };
  const [a, b] = laidLineEnds(box, item.points ?? ['w', 'e']);
  const to = { x: Math.min(1, Math.max(0, point.x)), y: Math.min(1, Math.max(0, point.y)) };
  const [start, end] = which === 'start' ? [to, b] : [a, to];
  if (Math.abs(start.x - end.x) < MIN_LAID_BOX_SIDE && Math.abs(start.y - end.y) < MIN_LAID_BOX_SIDE) return item;
  const line = laidLineFrom(start, end);
  return { ...item, box: line.box, points: line.points };
}
