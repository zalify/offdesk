import { playableUrl, originalFile, usingPreview } from '../footage/files.ts';
/**
 * Frames of a laid video shown along its bar: the file is opened in a hidden video of its own, and each frame asked for
 * (to the half second) is drawn once into a small canvas and kept, the newest {@link MAX_TILE_FRAMES} of them. A video
 * left with nothing to draw for {@link SOURCE_IDLE_MS} is let go (its frames stay); one that fails to open or seek is
 * not tried again for {@link RETRY_MS}. Local files stream from the picker or from a smaller copy. At most
 * {@link MAX_TILE_SOURCES} videos are open at once (idle ones are let go to open another), and a very wide one is drawn
 * no wider than {@link MAX_TILE_ASPECT} heights (lower instead).
 */

import { assetBytes } from '../host/assets.ts';
import { coverCrop, oneColour } from './model.ts';

const TILE_HEIGHT_PX = 64;
export const MAX_TILE_FRAMES = 320;
export const SOURCE_IDLE_MS = 4000;
export const RETRY_MS = 30_000;
const SEEK_TIMEOUT_MS = 4000;
export const MAX_TILE_SOURCES = 4;
export const MAX_TILE_ASPECT = 8;
const FRAME_STEP_S = 0.5;

/** The moment a frame is drawn for: to the half second, never before the start. */
export const snapTileSecond = (second: number): number => Math.max(0, Math.round(second / FRAME_STEP_S) * FRAME_STEP_S);

/** A frame's size: {@link TILE_HEIGHT_PX} high, or lower where it would be wider than {@link MAX_TILE_ASPECT} heights. */
export function tileSize(videoWidth: number, videoHeight: number): [number, number] {
  const scale = Math.min(TILE_HEIGHT_PX / videoHeight, (MAX_TILE_ASPECT * TILE_HEIGHT_PX) / videoWidth);
  return [Math.max(1, Math.round(videoWidth * scale)), Math.max(1, Math.round(videoHeight * scale))];
}

/** True for a ref whose bytes can be fetched here. */
export const fetchableRef = (ref: string): boolean => !ref.startsWith('local:') || playableUrl(ref) !== null;

interface Source {
  video: Promise<HTMLVideoElement | null>;
  /** Frames are drawn one after another: a seek waits for the one before. */
  queue: Promise<unknown>;
  busy: number;
  idle: ReturnType<typeof setTimeout> | null;
}

const sources = new Map<string, Source>();
const frames = new Map<string, Promise<HTMLCanvasElement | null>>();
const ratios = new Map<string, number>();
const lengths = new Map<string, number>();
const failedAt = new Map<string, number>();

const frameKey = (ref: string, second: number): string => `${ref}@${second}`;

function open(ref: string): Promise<HTMLVideoElement | null> {
  return (async () => {
    const file = originalFile(ref);
    const bytes = file ? null : await assetBytes(ref);
    if ((!file && bytes === null) || typeof document === 'undefined') return null;
    const video = document.createElement('video');
    video.muted = true;
    video.preload = 'auto';
    video.playsInline = true;
    video.src = URL.createObjectURL(file ?? new Blob([bytes!.slice(0)]));
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error('video'));
    });
    if (video.videoHeight > 0) ratios.set(ref, video.videoWidth / video.videoHeight);
    if (Number.isFinite(video.duration) && video.duration > 0) lengths.set(ref, video.duration + (usingPreview(ref)?.at ?? 0));
    return video;
  })().catch(() => null);
}

function letGo(ref: string): void {
  const source = sources.get(ref);
  if (source === undefined) return;
  sources.delete(ref);
  if (source.idle !== null) clearTimeout(source.idle);
  void source.video.then((video) => {
    if (video === null) return;
    const url = video.src;
    video.removeAttribute('src');
    video.load();
    if (url.startsWith('blob:')) URL.revokeObjectURL(url);
  });
}

export function resetTiles(ref: string): void {
  letGo(ref);
  failedAt.delete(ref);
  ratios.delete(ref);
  lengths.delete(ref);
  for (const key of [...frames.keys()]) if (key.startsWith(`${ref}@`)) frames.delete(key);
}

function failed(ref: string): void {
  failedAt.set(ref, Date.now());
  for (const key of [...frames.keys()]) if (key.startsWith(`${ref}@`)) frames.delete(key);
  letGo(ref);
}

function sourceOf(ref: string): Source | null {
  const known = sources.get(ref);
  if (known !== undefined) return known;
  const failure = failedAt.get(ref);
  if (failure !== undefined && Date.now() - failure < RETRY_MS) return null;
  failedAt.delete(ref);
  if (sources.size >= MAX_TILE_SOURCES) for (const [other, held] of sources) if (held.idle !== null) letGo(other);
  const source: Source = { video: open(ref), queue: Promise.resolve(), busy: 0, idle: null };
  sources.set(ref, source);
  return source;
}

function keep(key: string, frame: Promise<HTMLCanvasElement | null>): void {
  frames.set(key, frame);
  while (frames.size > MAX_TILE_FRAMES) {
    const oldest = frames.keys().next().value;
    if (oldest === undefined) break;
    frames.delete(oldest);
  }
}

const seeked = (video: HTMLVideoElement, at: number): Promise<boolean> =>
  new Promise<boolean>((resolve) => {
    if (Math.abs(video.currentTime - at) < 1e-3 && video.readyState >= 2) return resolve(true);
    const timer = setTimeout(() => resolve(false), SEEK_TIMEOUT_MS);
    video.onseeked = () => {
      clearTimeout(timer);
      resolve(true);
    };
    video.currentTime = at;
  });

/** The shape of the file's picture (width over height), once it is open. */
export const tileRatio = (ref: string): number | null => {
  if (!ratios.has(ref) && fetchableRef(ref)) sourceOf(ref);
  return ratios.get(ref) ?? null;
};

/** How long the video file plays, in seconds, once it is open. */
export const tileSeconds = (ref: string): number | null => {
  if (!lengths.has(ref) && fetchableRef(ref)) sourceOf(ref);
  return lengths.get(ref) ?? null;
};

/** The frame of the file at `second` (to the half second), drawn small; `null` when it cannot be read. */
export function tileFrame(ref: string, second: number): Promise<HTMLCanvasElement | null> {
  const at = snapTileSecond(Math.max(0, second - (usingPreview(ref)?.at ?? 0)));
  const key = frameKey(ref, at);
  const kept = frames.get(key);
  if (kept !== undefined) {
    frames.delete(key);
    frames.set(key, kept);
    return kept;
  }
  if (!fetchableRef(ref)) return Promise.resolve(null);
  const source = sourceOf(ref);
  if (source === null) return Promise.resolve(null);
  if (source.idle !== null) {
    clearTimeout(source.idle);
    source.idle = null;
  }
  source.busy += 1;
  const made = source.queue.then(async () => {
    const video = await source.video;
    if (video === null || !(video.videoHeight > 0)) {
      failed(ref);
      return null;
    }
    const to = Math.min(at, Math.max(0, video.duration - 0.05));
    if (!(await seeked(video, to))) {
      failed(ref);
      return null;
    }
    const canvas = document.createElement('canvas');
    const [width, height] = tileSize(video.videoWidth, video.videoHeight);
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas;
  });
  const frame = made.catch(() => null);
  source.queue = frame;
  void frame.finally(() => {
    source.busy -= 1;
    if (source.busy === 0 && sources.get(ref) === source) source.idle = setTimeout(() => letGo(ref), SOURCE_IDLE_MS);
  });
  keep(key, frame);
  return frame;
}

const PROBE_W = 64;
const PROBE_H = 36;
const flatAnswers = new WeakMap<HTMLCanvasElement, Map<string, boolean>>();

/**
 * Whether a frame, cut to the middle at `ratio` (width over height) and seen over `shown` of its width, is one flat
 * colour on a light ground and on a dark one alike (so a see-through frame counts too). Answers are kept per frame.
 */
export function frameIsFlat(frame: HTMLCanvasElement, ratio: number, shown: number): boolean {
  if (!(frame.width > 0 && frame.height > 0) || !(ratio > 0)) return false;
  const columns = Math.max(1, Math.ceil(PROBE_W * Math.min(1, Math.max(0, shown))));
  const key = `${Math.round(ratio * 100)}:${columns}`;
  const known = flatAnswers.get(frame) ?? new Map<string, boolean>();
  flatAnswers.set(frame, known);
  const answer = known.get(key);
  if (answer !== undefined) return answer;
  const context = probeContext();
  const crop = coverCrop(frame.width, frame.height, ratio, 1);
  const flat = context !== null && ['#ffffff', '#000000'].every((ground) => oneColour(probePixels(context, frame, crop, ground, columns)));
  known.set(key, flat);
  return flat;
}

let probe: CanvasRenderingContext2D | null | undefined;

/** One small canvas, read back often, that every flat-colour check draws on. */
function probeContext(): CanvasRenderingContext2D | null {
  if (probe === undefined) probe = Object.assign(document.createElement('canvas'), { width: PROBE_W, height: PROBE_H }).getContext('2d', { willReadFrequently: true });
  return probe;
}

/** The first `columns` columns of the cut part of `frame`, drawn small over `ground`. */
function probePixels(context: CanvasRenderingContext2D, frame: HTMLCanvasElement, crop: ReturnType<typeof coverCrop>, ground: string, columns: number): Uint8ClampedArray {
  context.fillStyle = ground;
  context.fillRect(0, 0, PROBE_W, PROBE_H);
  context.drawImage(frame, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, PROBE_W, PROBE_H);
  return context.getImageData(0, 0, columns, PROBE_H).data;
}
