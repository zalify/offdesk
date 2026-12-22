/**
 * The sums behind the boxes on the picture and the rows on the timeline: resizing a box, dragging a bar, a new
 * shape's box and name, the clips' sound row, and the bars of a wave.
 */

import {
  clampLaidBox,
  detachClipSound,
  isLaidMuted,
  laidPictureOrder,
  laidPartAt,
  laidSceneKey,
  laidSpan,
  MIN_LAID_BOX_SIDE,
  moveLaidStart,
  placeLaidAt,
  roundLaid,
  setLaidDuration,
  upsertLaidItem,
  type ClipSoundSource,
  type ClockPart,
  type ClipSoundUse,
  type LaidBox,
  type LaidInk,
  type LaidItem,
  type LaidPart,
  type LaidRecord,
  type LaidShape,
  type TitleInk,
} from '@openartifactsai/motion-core';
import * as words from './words.ts';

/** How long a new item lasts, as far as its scene allows. */
export const NEW_LAID_SECONDS = 3;

/**
 * Hands on only the latest of what comes in a frame: `deliver` hears the last value given before `schedule` runs it.
 * `now` delivers at once (what came before it in the frame is dropped).
 */
export function latestEachFrame<T>(deliver: (value: T) => void, schedule: (run: () => void) => void): (value: T, now?: boolean) => void {
  let pending: { value: T } | null = null;
  const run = (): void => {
    const next = pending;
    pending = null;
    if (next !== null) deliver(next.value);
  };
  return (value, now = false) => {
    const waiting = pending !== null;
    pending = { value };
    if (now) run();
    else if (!waiting) schedule(run);
  };
}

export const CORNERS = ['nw', 'ne', 'sw', 'se'] as const;
export type Corner = (typeof CORNERS)[number];

const round4 = (value: number): number => Math.round(value * 10000) / 10000;

/** The box kept to its allowed sizes, its sides to a hundredth of a percent. */
export function fitBox(box: LaidBox): LaidBox {
  const kept = clampLaidBox(box);
  return { x: round4(kept.x), y: round4(kept.y), w: round4(kept.w), h: round4(kept.h) };
}

/** The box moved by `dx`, `dy`. */
export const moveBox = (box: LaidBox, dx: number, dy: number): LaidBox => fitBox({ ...box, x: box.x + dx, y: box.y + dy });

/** A side of the box, which resizes it along one axis. */
export const EDGES = ['n', 'e', 's', 'w'] as const;
export type Edge = (typeof EDGES)[number];
export type Handle = Corner | Edge;

/** The smallest side of a box, as a share of the picture. */
const LEAST_SIDE = 0.02;

/**
 * A box resized from `handle` by `dx`, `dy` (fractions of the picture): the opposite corner or side stays put, and a
 * side moves along its own axis only. `keep` keeps the box's shape: `true` (Shift) follows a corner's wider pull,
 * `'picture'` (a photo or video) follows whichever side moved more and grows to twice the picture at most.
 */
export function resizeFrom(box: LaidBox, handle: Handle, dx: number, dy: number, keep: boolean | 'picture' = false): LaidBox {
  const west = handle.includes('w');
  const north = handle.includes('n');
  const alongX = west || handle.includes('e');
  const alongY = north || handle.includes('s');
  // How much of the change in width falls on the left side: all of it from the west, none from the east, half from n or s.
  const leftShare = west ? 1 : alongX ? 0 : 0.5;
  const topShare = north ? 1 : alongY ? 0 : 0.5;
  let w = alongX ? box.w + (west ? -dx : dx) : box.w;
  let h = alongY ? box.h + (north ? -dy : dy) : box.h;
  if (keep !== false && box.w > 0 && box.h > 0) {
    const sx = w / box.w;
    const sy = h / box.h;
    const corner = alongX && alongY;
    const byX = keep === true && corner ? sx >= sy : Math.abs(sx - 1) >= Math.abs(sy - 1);
    let scale = byX ? sx : sy;
    const floor = Math.max(LEAST_SIDE / box.w, LEAST_SIDE / box.h);
    if (keep === 'picture') {
      const caps = [2 / box.w, 2 / box.h];
      if (leftShare > 0) caps.push(1 + (box.x + 1) / (box.w * leftShare));
      if (topShare > 0) caps.push(1 + (box.y + 1) / (box.h * topShare));
      scale = Math.min(Math.max(scale, floor), ...caps);
    } else scale = Math.max(scale, floor);
    w = box.w * scale;
    h = box.h * scale;
  }
  w = Math.max(LEAST_SIDE, w);
  h = Math.max(LEAST_SIDE, h);
  return fitBox({ x: box.x + (box.w - w) * leftShare, y: box.y + (box.h - h) * topShare, w, h });
}

/**
 * Which track of a row each bar goes on, so bars that play at the same time are drawn one over the other: a bar
 * takes the first track free at its start. Bars are given as spans; `null` (not playing) gets track 0.
 */
export function rowTracks(spans: readonly ({ start: number; end: number } | null)[]): { track: number[]; count: number } {
  const ends: number[] = [];
  const order = spans.map((span, index) => ({ span, index })).sort((a, b) => (a.span?.start ?? 0) - (b.span?.start ?? 0));
  const track = spans.map(() => 0);
  for (const { span, index } of order) {
    if (span === null) continue;
    let free = ends.findIndex((end) => end <= span.start + 1e-6);
    if (free < 0) {
      free = ends.length;
      ends.push(span.end);
    } else ends[free] = span.end;
    track[index] = free;
  }
  return { track, count: Math.max(1, ends.length) };
}

export type Grip = 'move' | 'start' | 'end';

/** The item changed by a drag of `grip` over `seconds`. */
export function draggedItem(item: LaidItem, parts: readonly LaidPart[], grip: Grip, seconds: number, end?: number, latest?: number, fileLength?: number): LaidItem {
  const span = laidSpan(item, parts, end);
  if (span === null) return item;
  if (grip === 'move') return placeLaidAt(item, parts, Math.max(0, span.start + seconds), latest);
  if (grip === 'start') return moveLaidStart(item, parts, span.start + seconds, end);
  return setLaidDuration(item, span.end + seconds - span.start, fileLength);
}

/** A press of an arrow key moves a bar this far; with Shift, the larger step. */
export const LAID_KEY_STEP_SECONDS = 0.1;
export const LAID_BIG_KEY_STEP_SECONDS = 1;
/** Presses of the arrow keys this close together are one undo step. */
export const LAID_KEY_COMMIT_MS = 600;

/** What a run of arrow presses on a bar does: when it plays (`move`, `head`, `tail`) or where it is drawn (`order`). */
export type BarKeyWhat = 'move' | 'head' | 'tail' | 'order';

export interface BarKeyPress {
  key: string;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}

/**
 * What an arrow press on a bar is: Left and Right move it (Shift: a larger step), with Alt they change its length,
 * with Alt and Shift they move its start; Up and Down draw it over or under the others. Anything else is not ours.
 */
export function barKeyOf(press: BarKeyPress): { what: BarKeyWhat; step: number } | null {
  if (press.ctrlKey || press.metaKey) return null;
  if (press.key === 'ArrowUp' || press.key === 'ArrowDown') return press.altKey || press.shiftKey ? null : { what: 'order', step: press.key === 'ArrowUp' ? -1 : 1 };
  if (press.key !== 'ArrowLeft' && press.key !== 'ArrowRight') return null;
  const sign = press.key === 'ArrowLeft' ? -1 : 1;
  if (press.altKey && press.shiftKey) return { what: 'head', step: sign * LAID_KEY_STEP_SECONDS };
  if (press.altKey) return { what: 'tail', step: sign * LAID_KEY_STEP_SECONDS };
  return { what: 'move', step: sign * (press.shiftKey ? LAID_BIG_KEY_STEP_SECONDS : LAID_KEY_STEP_SECONDS) };
}

/** The item a time key leaves: moved, its start moved, or its length changed by `step` seconds. */
export function keyedItem(item: LaidItem, parts: readonly LaidPart[], what: Exclude<BarKeyWhat, 'order'>, step: number, fileLength?: number): LaidItem {
  return draggedItem(item, parts, what === 'move' ? 'move' : what === 'head' ? 'start' : 'end', step, undefined, undefined, fileLength);
}

/**
 * A clip's sound split off and moved by `seconds` in one go, as a drag of it does; `null` when it could not move.
 */
export function detachedAndMoved(record: LaidRecord, source: ClipSoundSource, parts: readonly LaidPart[], seconds: number, random?: () => number): { record: LaidRecord; id: string } | null {
  const detached = detachClipSound(record, source, random);
  const sound = detached.record.items.find((item) => item.id === detached.id);
  if (sound === undefined) return null;
  const moved = draggedItem(sound, parts, 'move', seconds);
  return { record: upsertLaidItem(detached.record, moved), id: detached.id };
}

/** A box `w` of the picture's width wide, `ratio` (width over height, in pixels) in shape, centred. */
export function centredBox(w: number, ratio: number, pictureRatio: number): LaidBox {
  let width = w;
  let height = (w * pictureRatio) / ratio;
  if (height > 0.8) {
    width = (width * 0.8) / height;
    height = 0.8;
  }
  const round = (value: number): number => Math.round(value * 10000) / 10000;
  return { x: round((1 - width) / 2), y: round((1 - height) / 2), w: round(width), h: round(height) };
}

/**
 * What an item is called: its own name, else its kind and its number among the items of that kind (a shape among the
 * shapes of its form, counted from the topmost), so "Rectangle 2" or "Video 1". The number is worked out, never stored.
 */
export function laidDisplayName(items: readonly LaidItem[], item: LaidItem): string {
  if (item.name !== undefined) return item.name;
  const same = (item.kind === 'shape' ? [...items].reverse() : items).filter((each) => each.kind === item.kind && each.shape === item.shape);
  const n = Math.max(1, same.findIndex((each) => each.id === item.id) + 1);
  return item.kind === 'shape' ? `${words.SHAPE_NAMES[item.shape ?? 'rect']} ${n}` : `${words.KIND_NAMES[item.kind]} ${n}`;
}

/** The ink a new shape takes: the film's accent, else the second last it offers. */
export function newShapeInk(inks: readonly TitleInk[]): LaidInk {
  const ink = inks.find((each) => each.name === 'accent') ?? inks[inks.length - 2] ?? inks[0];
  return (ink?.name ?? 'accent') as LaidInk;
}

/**
 * A new shape in the middle of the picture: a rectangle a third of its width and height with slightly rounded corners,
 * a circle a third of its short side across, a line a third of its width. Each shape already showing moves the next
 * one down and right a little, so a new one never hides under the last.
 */
export function shapeItem(shape: LaidShape, record: LaidRecord, id: string, pictureRatio: number, ink: LaidInk, showing = 0): LaidItem {
  const stroke = shape === 'line' || shape === 'arrow';
  const third = 1 / 3;
  const [w, h] =
    shape === 'oval' ? (pictureRatio >= 1 ? [third / pictureRatio, third] : [third, third * pictureRatio]) : stroke ? [third, MIN_LAID_BOX_SIDE] : [third, third];
  const shift = (showing % 5) * 0.04;
  const round = (value: number): number => Math.round(value * 1000) / 1000;
  return {
    id,
    kind: 'shape',
    scene: '',
    at: 0,
    dur: NEW_LAID_SECONDS,
    box: { x: round((1 - w) / 2 + shift), y: round((1 - h) / 2 + shift), w: round(w), h: round(h) },
    shape,
    ink,
    ...(shape === 'rect' ? { round: 0.02 } : {}),
    ...(stroke ? { points: ['w', 'e'] as ['w', 'e'] } : {}),
  };
}

export interface ClipSoundRowItem {
  source: ClipSoundSource;
  use: ClipSoundUse;
  /** Seconds on the play clock. */
  start: number;
  end: number;
  /** Detached: heard from the sound row instead. */
  off: boolean;
}

/** The clips' sound as the row shows it: one bar per use, by its scene. */
export function clipSoundRow(own: readonly ClipSoundUse[], parts: readonly LaidPart[], record: LaidRecord): ClipSoundRowItem[] {
  const rows: ClipSoundRowItem[] = [];
  for (const use of own) {
    const index = laidPartAt(parts, use.at);
    const part = parts[index];
    if (part === undefined) continue;
    const source: ClipSoundSource = {
      scene: part.key,
      asset: use.name,
      label: part.label ?? part.key,
      at: roundLaid(use.at - part.start),
      dur: roundLaid(use.dur),
      from: roundLaid(use.second),
      level: use.level,
    };
    rows.push({ source, use, start: use.at, end: use.at + use.dur, off: isLaidMuted(record, part.key, use.name) });
  }
  return rows;
}

/** Bars are this many pixels apart, and there are at most this many in one bar of the row. */
export const WAVE_BAR_PX = 3;
export const MOST_WAVE_BARS = 4000;

export interface DecodedWave {
  /** The first channel. */
  samples: Float32Array;
  rate: number;
}

/** Reads a file's sound for its wave. Decoding takes the bytes away from whoever holds them, and the bytes are
 *  shared with the clips' own sound, so it decodes a copy. */
export async function decodeWave(bytes: ArrayBuffer, decoder: { decodeAudioData(bytes: ArrayBuffer): Promise<AudioBuffer> }): Promise<DecodedWave> {
  const buffer = await decoder.decodeAudioData(bytes.slice(0));
  return { samples: buffer.getChannelData(0), rate: buffer.sampleRate };
}

/** How many bars fit across `px` pixels. */
export const waveBarCount = (px: number): number => Math.max(0, Math.min(MOST_WAVE_BARS, Math.floor(px / WAVE_BAR_PX)));

/**
 * `count` bars for the `dur` seconds from `from` of the file: each the loudest sample under it (about 64 read per bar),
 * times `level`, between 0 and 1. Past the file's end the bars are 0.
 */
export function waveBars(wave: DecodedWave, from: number, dur: number, count: number, level = 1): number[] {
  if (!(count > 0) || !(dur > 0)) return [];
  const first = Math.max(0, from) * wave.rate;
  const span = (dur * wave.rate) / count;
  const stride = Math.max(1, Math.floor(span / 64));
  const bars: number[] = [];
  for (let index = 0; index < count; index += 1) {
    let peak = 0;
    const start = Math.floor(first + index * span);
    const end = Math.min(wave.samples.length, Math.floor(first + (index + 1) * span));
    for (let sample = start; sample < end; sample += stride) peak = Math.max(peak, Math.abs(wave.samples[sample] ?? 0));
    bars.push(Math.min(1, Math.round(peak * Math.max(0, level) * 1000) / 1000));
  }
  return bars;
}

/** The bars as one path in a box `count * WAVE_BAR_PX` wide and 1 high, centred on the middle line. */
export function wavePath(bars: readonly number[]): string {
  return bars
    .map((bar, index) => {
      const h = Math.max(0.04, bar);
      const x = index * WAVE_BAR_PX;
      return `M${x} ${(1 - h) / 2}h2v${h}h-2Z`;
    })
    .join('');
}

/** At most this many frames along one bar. */
export const MOST_LAID_TILES = 8;
/** A frame is never drawn narrower than this many pixels. */
const LEAST_TILE_PX = 24;
/** The shape frames are drawn in until the file says its own. */
export const DEFAULT_TILE_RATIO = 16 / 9;

export interface LaidTile {
  /** Pixels from the bar's left edge, and wide. */
  left: number;
  width: number;
  /** The second of the file the frame is from. */
  second: number;
}

/**
 * The frames along a bar `widthPx` × `heightPx` that plays `dur` seconds of the file from `from`: each as wide as the
 * picture's shape makes it at that height (at most twice the height), as many as fill the bar (at most eight, which
 * then grow to fill it), each showing the moment under its middle.
 */
export function laidTiles(widthPx: number, heightPx: number, ratio: number, from: number, dur: number): LaidTile[] {
  if (!(widthPx > 0) || !(heightPx > 0) || !(dur > 0)) return [];
  const shape = Number.isFinite(ratio) && ratio > 0 ? ratio : DEFAULT_TILE_RATIO;
  const natural = Math.min(heightPx * 2, Math.max(LEAST_TILE_PX, heightPx * shape));
  const count = Math.max(1, Math.min(MOST_LAID_TILES, Math.ceil(widthPx / natural)));
  const width = Math.max(natural, widthPx / MOST_LAID_TILES);
  const perPx = dur / widthPx;
  return Array.from({ length: count }, (_, index) => ({
    left: index * width,
    width,
    second: Math.round((from + Math.min(dur - 0.05, (index + 0.5) * width * perPx)) * 100) / 100,
  }));
}

/** Whether an RGBA image is one colour: no channel's lightest and darkest differ by more than `spread` (alpha not read). */
export function oneColour(data: ArrayLike<number>, spread = 8): boolean {
  const low = [255, 255, 255];
  const high = [0, 0, 0];
  for (let index = 0; index < data.length; index += 1) {
    const channel = index % 4;
    if (channel === 3) continue;
    const value = data[index] ?? 0;
    if (value < low[channel]!) low[channel] = value;
    if (value > high[channel]!) high[channel] = value;
    if (high[channel]! - low[channel]! > spread) return false;
  }
  return true;
}

/** A bar shows as a plain block when every frame it has drawn is one colour (none drawn yet: not plain). */
export const plainBar = (flats: readonly (boolean | undefined)[]): boolean => flats.some((flat) => flat !== undefined) && flats.every((flat) => flat !== false);

/** The box a frame `w` × `h` is drawn into a `boxW` × `boxH` canvas at, filling it and cut to its middle. */
export function coverCrop(w: number, h: number, boxW: number, boxH: number): { sx: number; sy: number; sw: number; sh: number } {
  const scale = Math.max(boxW / w, boxH / h);
  const sw = boxW / scale;
  const sh = boxH / scale;
  return { sx: (w - sw) / 2, sy: (h - sh) / 2, sw, sh };
}

/** The color a shape's ink shows as: a palette color by its name among `inks`, a `#rrggbb` as it is, else white. */
export function laidInkValue(ink: string | undefined, inks: readonly TitleInk[]): string {
  const name = ink ?? 'accent';
  if (name.startsWith('#')) return name;
  return inks.find((each) => each.name === name)?.value ?? '#ffffff';
}

/** Where the item is among its rows: pictures and shapes counted from the topmost, sounds among the sounds. */
export function laidRowPlace(record: LaidRecord, item: LaidItem): { n: number; total: number } {
  const ids = item.kind === 'sound' ? record.items.filter((each) => each.kind === 'sound').map((each) => each.id) : laidPictureOrder(record.items);
  return { n: ids.indexOf(item.id) + 1, total: ids.length };
}

/** A scene plays at its own speed while its length as played is within this share of its own. */
const SAME_SPEED = 0.001;

/**
 * A sound split off a scene's clip that no longer keeps time with it: that scene now plays faster or slower than its
 * own length, and the sound does not.
 */
export function soundOutOfStep(item: LaidItem, parts: readonly Pick<ClockPart, 'key' | 'filmDur' | 'playDur'>[]): boolean {
  if (item.kind !== 'sound' || item.of === undefined) return false;
  return parts.some((part, index) => laidSceneKey(part.key, index) === item.of && part.filmDur > 0 && Math.abs(part.playDur / part.filmDur - 1) >= SAME_SPEED);
}

/** One of several files to lay one after another: its seconds, and whether it is a photo. */
export interface InTurn {
  seconds: number;
  photo: boolean;
}

/**
 * Where files laid one after another from `at` start, and how long each is, in a film that ends at `end`. Photos
 * alone that would run past the end are moved earlier to end with the film (not before its start), a lone photo
 * shortened to what is left. `null` when a photo would still run past the end.
 */
export function layInTurn(files: readonly InTurn[], at: number, end: number): { starts: number[]; seconds: number[] } | null {
  if (files.length === 0) return null;
  const total = files.reduce((sum, file) => sum + file.seconds, 0);
  const toEnd = files.every((file) => file.photo) && at + total > end;
  const starts: number[] = [];
  let next = toEnd ? Math.max(0, end - total) : at;
  for (const file of files) {
    starts.push(next);
    next += file.seconds;
  }
  const seconds = files.map((file) => file.seconds);
  const last = files.length - 1;
  if (toEnd) {
    const left = Math.floor((end - starts[last]!) * 1000 + 1e-6) / 1000;
    if (last === 0 || left > seconds[last]! - 0.01) seconds[last] = left;
  }
  const over = files.some((file, index) => file.photo && starts[index]! + seconds[index]! > end + 0.01);
  return over || seconds.some((each) => each <= 0) ? null : { starts, seconds };
}
