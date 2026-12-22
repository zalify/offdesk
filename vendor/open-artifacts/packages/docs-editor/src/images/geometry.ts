/** The arithmetic of pictures and videos: which files are taken, size names, alt text, crops and widths. */
import { hostedVideoOf, validPictureSize } from '@openartifactsai/docs-core';

/** Pictures and videos larger than this are not taken. */
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

/** The most files one paste, drop or pick adds. */
export const MAX_IMAGE_FILES = 20;

/** Picture types the doc can read the size of, and so keeps. */
export const IMAGE_TYPES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml']);

/** Video types the page plays, and so keeps. */
export const VIDEO_TYPES: ReadonlySet<string> = new Set(['video/mp4', 'video/webm']);

/** Whether a stored file's type (`mime` of a `media` atom) is a video. */
export const isVideoType = (mime: unknown): boolean => typeof mime === 'string' && VIDEO_TYPES.has(mime.toLowerCase().split(';')[0]!.trim());

/** Whether a `media` atom shows a video: a stored file the page plays, or one on YouTube. */
export const showsVideo = (attrs: Readonly<Record<string, unknown>> | null | undefined): boolean => isVideoType(attrs?.mime) || !!hostedVideoOf(attrs);

/** What the file picker of each kind offers. */
export const PICK_TYPES = { image: [...IMAGE_TYPES].join(','), video: [...VIDEO_TYPES].join(',') } as const;

/**
 * Files a reader would rather keep as a document than see in the page (a PDF, a sheet, some code): the doc says it
 * holds only pictures and videos, rather than calling them an unsupported type.
 */
const DOCUMENT_FILES: ReadonlySet<string> = new Set(['doc', 'docx', 'rtf', 'odt', 'pdf', 'txt', 'md', 'tex', 'xls', 'xlsx', 'csv', 'tsv', 'ppt', 'pptx', 'json', 'xml', 'yaml', 'yml', 'log', 'js', 'ts', 'py']);

const extensionOf = (name: string): string => /\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1]?.toLowerCase() ?? '';

/** Why a file stayed out: a type the doc can't show, a document, over 25 MB, unreadable, or its upload failed. */
export type MediaRefusal = 'type' | 'document' | 'large' | 'largeVideo' | 'damaged' | 'failed';

export type FileVerdict = 'ok' | MediaRefusal;

/** Whether `file` may go in, judged from its type, name and size before anything is read. */
export function judgeImageFile(file: { type: string; size: number; name?: string }): FileVerdict {
  const type = file.type.toLowerCase();
  const video = VIDEO_TYPES.has(type);
  if (!IMAGE_TYPES.has(type) && !video) return DOCUMENT_FILES.has(extensionOf(file.name ?? '')) ? 'document' : 'type';
  if (file.size === 0) return 'damaged';
  if (file.size > MAX_IMAGE_BYTES) return video ? 'largeVideo' : 'large';
  return 'ok';
}

const quoted = (name: string) => `“${name}”`;

/** What one file of each kind is told, by its name. */
const ONE: Record<MediaRefusal, (name: string) => string> = {
  type: name => `${quoted(name)} isn\u2019t a supported file type. Use a PNG, JPEG, GIF, WebP, or SVG image, or an MP4 or WebM video.`,
  document: name => `This document can’t hold ${name}, only images and videos.`,
  large: name => `${quoted(name)} is too large to add (25 MB max).`,
  largeVideo: name => `${quoted(name)} is too large to add (25 MB max). Trim or compress it first.`,
  damaged: name => `${quoted(name)} is damaged or isn’t an image.`,
  failed: name => `Couldn't add "${name}" — try again.`,
};

/** What several files of a kind are told, by how many. */
const MANY: Record<Exclude<MediaRefusal, 'largeVideo'>, (n: number) => string> = {
  type: n => `${n} files aren\u2019t a supported type. Use PNG, JPEG, GIF, WebP, or SVG images, or MP4 or WebM videos.`,
  document: n => `This document can’t hold these ${n} files, only images and videos.`,
  large: n => `${n} files are too large to add (25 MB max each).`,
  damaged: n => `${n} files are damaged or aren’t images.`,
  failed: n => `Couldn’t add ${n} files. Try again.`,
};

/** A note for each kind of refusal among `refused`, one sentence each: by the file's name when it is the only one. */
export function refusalMessages(refused: readonly { kind: MediaRefusal; name: string }[]): string[] {
  const kinds = new Map<Exclude<MediaRefusal, 'largeVideo'>, { kind: MediaRefusal; name: string }[]>();
  for (const each of refused) {
    const kind = each.kind === 'largeVideo' ? 'large' : each.kind;
    kinds.set(kind, [...(kinds.get(kind) ?? []), each]);
  }
  return [...kinds.entries()].map(([kind, files]) => (files.length === 1 ? ONE[files[0]!.kind](files[0]!.name) : MANY[kind](files.length)));
}

const many = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** Said once the added pictures and videos are in. */
export function addedMessage(images: number, videos: number): string {
  if (images && videos) return `${many(images, 'image')} and ${many(videos, 'video')} added`;
  if (videos) return videos === 1 ? 'Video added' : `${many(videos, 'video')} added`;
  return images === 1 ? 'Image added' : `${many(images, 'image')} added`;
}

/** Said when more files were given than one add takes. */
export const firstOfMessage = (given: number, max = MAX_IMAGE_FILES): string => `Adding the first ${max} of ${given} ${given === 1 ? 'file' : 'files'}.`;

/** The size names of the size menu, and what the doc stores for each. */
export const IMAGE_SIZES = [
  { width: 'small', label: 'Small' },
  { width: 'medium', label: 'Medium' },
  { width: 'large', label: 'Large' },
  { width: 'full', label: 'Extra large' },
] as const;

export type ImageSize = (typeof IMAGE_SIZES)[number]['width'];

export function sizeOf(width: unknown): ImageSize | null {
  return IMAGE_SIZES.find(size => size.width === width)?.width ?? null;
}

export const sizeLabel = (size: ImageSize) => IMAGE_SIZES.find(item => item.width === size)!.label;

/** Longest alt text kept. */
export const ALT_MAX = 2048;

/** Alt text as it is kept: on one line, without invisible characters, trimmed; empty is null. */
export function cleanAlt(text: string): string | null {
  const flat = text
    .replace(/[\t\n\r\u000B\u000C\u0085\u2028\u2029]+/g, ' ')
    .replace(/[\u0000-\u001F\u007F-\u009F\u00AD\u061C\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/g, '')
    .trim();
  return flat ? flat : null;
}

/** The kept part of a picture, as fractions of the whole. */
export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const FULL_CROP: CropRect = { x: 0, y: 0, w: 1, h: 1 };

export type CropEdge = 'n' | 's' | 'e' | 'w';
export type CropCorner = 'nw' | 'ne' | 'sw' | 'se';
export type CropHandle = CropEdge | CropCorner;

/** Narrowest crop, as a fraction of the picture. */
const MIN_SIDE = 0.02;
/** How close to the picture's edge, or to where the crop started, a drag snaps to it. */
const SNAP = 0.01;

const round4 = (value: number) => Math.round(value * 1e4) / 1e4;
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const near = (value: number, target: number) => (Math.abs(value - target) < SNAP ? target : value);

/**
 * The crop after dragging one edge to the pointer, at (`fx`, `fy`) as fractions of the whole picture.
 * The edge snaps to the picture's sides and to where it was when crop mode began (`entry`).
 */
export function dragCropEdge(rect: CropRect, edge: CropEdge, fx: number, fy: number, entry: CropRect): CropRect {
  const x = clamp01(fx);
  const y = clamp01(fy);
  const next = { ...rect };
  if (edge === 'w') {
    const left = Math.min(x < SNAP ? 0 : near(x, entry.x), rect.x + rect.w - MIN_SIDE);
    next.w = rect.x + rect.w - left;
    next.x = left;
  } else if (edge === 'e') {
    const right = Math.max(x > 1 - SNAP ? 1 : near(x, entry.x + entry.w), rect.x + MIN_SIDE);
    next.w = right - rect.x;
  } else if (edge === 'n') {
    const top = Math.min(y < SNAP ? 0 : near(y, entry.y), rect.y + rect.h - MIN_SIDE);
    next.h = rect.y + rect.h - top;
    next.y = top;
  } else {
    const bottom = Math.max(y > 1 - SNAP ? 1 : near(y, entry.y + entry.h), rect.y + MIN_SIDE);
    next.h = bottom - rect.y;
  }
  return next;
}

/** Dragging any of the 8 crop handles (4 edges + 4 corners). */
export function dragCropHandle(rect: CropRect, handle: CropHandle, fx: number, fy: number, entry: CropRect): CropRect {
  let next = rect;
  if (handle.includes('n')) next = dragCropEdge(next, 'n', fx, fy, entry);
  if (handle.includes('s')) next = dragCropEdge(next, 's', fx, fy, entry);
  if (handle.includes('w')) next = dragCropEdge(next, 'w', fx, fy, entry);
  if (handle.includes('e')) next = dragCropEdge(next, 'e', fx, fy, entry);
  return next;
}

/** Nudges a crop handle by fractional delta `(dx, dy)` via keyboard arrows. */
export function nudgeCropHandle(rect: CropRect, handle: CropHandle, dx: number, dy: number): CropRect {
  let next = { ...rect };
  if (handle.includes('w')) {
    const left = clamp01(Math.min(next.x + dx, next.x + next.w - MIN_SIDE));
    next.w = next.x + next.w - left;
    next.x = left;
  }
  if (handle.includes('e')) {
    const right = clamp01(Math.max(next.x + next.w + dx, next.x + MIN_SIDE));
    next.w = right - next.x;
  }
  if (handle.includes('n')) {
    const top = clamp01(Math.min(next.y + dy, next.y + next.h - MIN_SIDE));
    next.h = next.y + next.h - top;
    next.y = top;
  }
  if (handle.includes('s')) {
    const bottom = clamp01(Math.max(next.y + next.h + dy, next.y + MIN_SIDE));
    next.h = bottom - next.y;
  }
  return next;
}

/** Pans the crop window within the picture bounds without changing its size. */
export function panCropRect(rect: CropRect, dx: number, dy: number): CropRect {
  const x = Math.min(1 - rect.w, Math.max(0, rect.x + dx));
  const y = Math.min(1 - rect.h, Math.max(0, rect.y + dy));
  return { ...rect, x: round4(x), y: round4(y) };
}

/**
 * Zooms the image inside the crop window (`factor > 1` zooms in -> smaller crop rect; `factor < 1` zooms out -> larger rect).
 * Returns the clamped rect, resulting zoom percent (100 = full width), and whether a zoom limit was hit.
 */
export function zoomCropRect(rect: CropRect, factor: number): { rect: CropRect; percent: number; limit: 'in' | 'out' | null } {
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const rawW = rect.w / factor;
  const rawH = rect.h / factor;
  let w = rawW;
  let h = rawH;
  let limit: 'in' | 'out' | null = null;
  if (w > 1 || h > 1) {
    const scale = Math.min(1 / w, 1 / h);
    w = Math.min(1, w * scale);
    h = Math.min(1, h * scale);
    limit = 'out';
  } else if (w < MIN_SIDE || h < MIN_SIDE) {
    const scale = Math.max(MIN_SIDE / w, MIN_SIDE / h);
    w = Math.max(MIN_SIDE, Math.min(1, w * scale));
    h = Math.max(MIN_SIDE, Math.min(1, h * scale));
    limit = 'in';
  }
  const x = Math.min(1 - w, Math.max(0, cx - w / 2));
  const y = Math.min(1 - h, Math.max(0, cy - h / 2));
  const next = { x: round4(x), y: round4(y), w: round4(w), h: round4(h) };
  const percent = Math.round(100 / Math.min(next.w, next.h));
  return { rect: next, percent, limit };
}

/** The crop as the doc keeps it: rounded and inside the picture; null when it keeps the whole picture. */
export function storedCrop(rect: CropRect): CropRect | null {
  const w = Math.min(1, Math.max(0.01, round4(rect.w)));
  const h = Math.min(1, Math.max(0.01, round4(rect.h)));
  const x = Math.min(1 - w, Math.max(0, round4(rect.x)));
  const y = Math.min(1 - h, Math.max(0, round4(rect.y)));
  return w >= 1 && h >= 1 ? null : { x: round4(x), y: round4(y), w, h };
}

export const sameCrop = (a: CropRect | null, b: CropRect | null) => {
  const left = a ?? FULL_CROP;
  const right = b ?? FULL_CROP;
  return round4(left.x) === round4(right.x) && round4(left.y) === round4(right.y) && round4(left.w) === round4(right.w) && round4(left.h) === round4(right.h);
};

/** Narrowest width a drag can give a picture, in pixels. */
export const MIN_IMAGE_WIDTH = 40;

/** A dragged width, kept between {@link MIN_IMAGE_WIDTH} and the room there is. */
export function clampWidth(width: number, room: number): number {
  return Math.round(Math.max(MIN_IMAGE_WIDTH, Math.min(width, Math.max(MIN_IMAGE_WIDTH, room))));
}

/**
 * The width a side handle's drag asks for, from the width at the press and how far the pointer went (`delta`, screen
 * px). A picture sits in its line by the line's `text-align`, so a centered one grows by both sides at once and its
 * edge moves half as far as its width changes: the width changes by as much as keeps the dragged edge under the
 * pointer. A handle on the side that stays put (the left one of a left-aligned picture) changes the width by `delta`.
 */
export function draggedWidth(side: 'e' | 'w', startWidth: number, delta: number, textAlign: string, direction: string): number {
  const rtl = direction === 'rtl';
  const share =
    textAlign === 'center' || textAlign === '-webkit-center'
      ? 0.5
      : textAlign === 'right' || textAlign === '-webkit-right' || (textAlign === 'end' && !rtl) || ((textAlign === 'start' || textAlign === 'justify') && rtl)
        ? 1
        : 0;
  // How far the dragged edge moves for each pixel of width.
  const follows = side === 'e' ? 1 - share : share;
  const grow = side === 'e' ? delta : -delta;
  return startWidth + (follows > 0 ? grow / follows : grow);
}

/**
 * The width that puts a picture's dragged edge at `target` (screen px). `edgeAt` draws the picture at a width and
 * says where that edge then is; the answer starts from `guess` ({@link draggedWidth}) and follows the line through
 * the last two tries, as a picture in a cell that widens with it moves differently from one in a fixed column. Null
 * when the edge does not move as the width changes (it is the side that stays put).
 */
export function widthForEdge(
  target: number,
  edgeAt: (width: number) => number,
  start: { width: number; edge: number },
  guess: number,
  clamp: (width: number) => number,
): number | null {
  let [width, edge] = [start.width, start.edge];
  let next = clamp(guess);
  for (let tries = 0; tries < 4; tries++) {
    const landed = edgeAt(next);
    if (Math.abs(landed - target) < 0.5) return next;
    if (Math.abs(landed - edge) < 0.01) return next === width ? next : null;
    const better = clamp(next + ((target - landed) * (next - width)) / (landed - edge));
    if (better === next) return next;
    [width, edge, next] = [next, landed, better];
  }
  return next;
}

/**
 * The width a picture keeps after a crop: a size name stays (it is a share of the column); otherwise the picture keeps
 * its scale, so it is the whole picture's shown width times the part kept.
 */
export function widthAfterCrop(width: unknown, fullWidth: number, crop: CropRect | null): string | number | null {
  if (sizeOf(width)) return width as ImageSize;
  if (typeof width !== 'number' && !crop) return null;
  return Math.max(MIN_IMAGE_WIDTH, Math.round(fullWidth * (crop ?? FULL_CROP).w));
}

/** A picture's pixel size, read from what the browser decoded: null when it has none. */
export function pixelDims(width: number, height: number): { w: number; h: number } | null {
  const size = { w: Math.round(width), h: Math.round(height) };
  return validPictureSize(size) ? size : null;
}

/** A saved picture can predate the recording of its pixel size. */
export function storedDims(value: unknown): { w: number; h: number } | null {
  const dims = value as { w?: unknown; h?: unknown } | null;
  return dims && typeof dims.w === 'number' && typeof dims.h === 'number' ? pixelDims(dims.w, dims.h) : null;
}

/** The box an upload's placeholder takes: the picture's own size, no wider than `room`. */
export function placeholderBox(dims: { w: number; h: number } | null, room: number): { w: number; h: number } {
  const source = dims ?? { w: 320, h: 180 };
  const w = Math.max(48, Math.min(source.w, room));
  return { w: Math.round(w), h: Math.max(24, Math.round((w * source.h) / source.w)) };
}

/** A downloaded picture's file name: after its tab. */
export function imageFileName(tabName: string | undefined, ext: 'png' | 'jpg'): string {
  const base = (tabName ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return `${base ? `${base} image` : 'image'}.${ext}`;
}
