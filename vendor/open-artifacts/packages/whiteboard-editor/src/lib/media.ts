/**
 * Browser helpers for pictures and videos people add to the board: telling
 * which files the board takes, shrinking pictures to fit the stored limits,
 * encoding a small inline picture when uploads are unavailable, and reading
 * a video's size and first frame.
 *
 * Everything here needs a DOM (canvas, `createImageBitmap`, `<video>`).
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { videoLimit } from '@openartifactsai/editor-kit/video-shrink';
import { blobToDataUrl, drawScaled, edgeScale, encodePreferringWebp } from '@openartifactsai/export-kit';
import { isArtifactError } from '@openartifactsai/runtime';
import { withoutLocation } from './media-location.ts';

/** Picture types the board takes. */
export const IMAGE_MIME_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml'];
/** Picture types that are re-encoded before upload (browsers draw them, the board stores a raster). */
const TRANSCODED_IMAGE_TYPES: readonly string[] = ['image/avif', 'image/bmp', 'image/svg+xml'];
/** Video types the board plays (QuickTime files are taken when they are really MP4). */
export const VIDEO_MIME_TYPES: readonly string[] = ['video/mp4', 'video/webm'];
const QUICKTIME = 'video/quicktime';

/** Largest GIF uploaded as is (2 MB); larger ones keep only a still frame. */
export const MAX_IMAGE_UPLOAD_BYTES = 2 * 1024 * 1024;
/** Stored pictures are shrunk under this many bytes (1.5 MB)… */
export const MAX_STORED_IMAGE_BYTES = 1.5 * 1024 * 1024;
/** …and this many pixels on the longest edge (long or wide pictures keep more, see {@link storedImageEdge}). */
export const MAX_STORED_IMAGE_EDGE = 2560;
/** The longest edge a long or wide stored picture can keep. */
const MAX_WIDENED_EDGE = 8192;
/** A stored picture keeps up to this share of the pixels of a square at {@link MAX_STORED_IMAGE_EDGE}. */
const STORED_AREA_SHARE = 0.75;
/** Largest inline picture, in bytes, when uploads are unavailable. */
export const MAX_INLINE_IMAGE_BYTES = 70 * 1024;
/** Largest video stored as is where the host names no limit of its own (32 MB); larger ones are shrunk first where the browser can. */
export const MAX_VIDEO_UPLOAD_BYTES = 32 * 1024 * 1024;

/** First longest edge tried for an inline picture. */
const INLINE_START_EDGE = 1280;
/** Each retry shrinks the edge by this ratio. */
const SHRINK_RATIO = 0.7;
/** Smallest edge tried before giving up. */
const MIN_EDGE = 64;

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  avif: 'image/avif',
  bmp: 'image/bmp',
  gif: 'image/gif',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: QUICKTIME,
};

/** A file's type, guessed from its name when the browser left it empty. */
export function fileMimeType(file: Pick<File, 'type' | 'name'>): string {
  const declared = (file.type.split(';')[0] ?? '').trim().toLowerCase();
  if (declared) return declared;
  const extension = /\.(\w+)$/.exec(file.name)?.[1]?.toLowerCase() ?? '';
  return MIME_BY_EXTENSION[extension] ?? '';
}

/** Picture formats only some browsers open, by the name people know them by. */
export type PartlyOpenedFormat = 'HEIC' | 'TIFF';

/** The format of a HEIC or TIFF file (by its type or its name), else `undefined`. */
export function partlyOpenedFormat(file: Pick<File, 'type' | 'name'>): PartlyOpenedFormat | undefined {
  const type = file.type.toLowerCase();
  const extension = /\.(\w+)$/.exec(file.name)?.[1]?.toLowerCase() ?? '';
  if (type.startsWith('image/heic') || type.startsWith('image/heif') || extension === 'heic' || extension === 'heif') return 'HEIC';
  if (type.startsWith('image/tiff') || extension === 'tif' || extension === 'tiff') return 'TIFF';
  return undefined;
}

/** True for a declared HEIC or TIFF type: such pictures are taken, and re-encoded, when the browser can open them. */
function declaresPartlyOpened(type: string): boolean {
  return type !== '' && partlyOpenedFormat({ type, name: '' }) !== undefined;
}

/** True for a picture the board takes (directly or re-encoded). */
export function isImageFile(file: Pick<File, 'type' | 'name'>): boolean {
  const type = fileMimeType(file);
  return IMAGE_MIME_TYPES.includes(type) || TRANSCODED_IMAGE_TYPES.includes(type) || declaresPartlyOpened(file.type);
}

/** True for any video file (whether the board can play it is checked on insert). */
export function isVideoFile(file: Pick<File, 'type' | 'name'>): boolean {
  return fileMimeType(file).startsWith('video/');
}

/** True for a file the board takes as a picture or a video. */
export function isBoardMediaFile(file: Pick<File, 'type' | 'name'>): boolean {
  return isImageFile(file) || isVideoFile(file);
}

/** Why a picture or video was refused, in words people read. */
export type MediaRefusal =
  | 'unsupported_type'
  | 'too_large'
  | 'old_quicktime'
  | 'unplayable'
  | 'unavailable'
  | 'upload_failed'
  | 'decode_failed'
  | 'svg_unreadable'
  | 'svg_timeout'
  | 'add_failed'
  | 'heic_unopened'
  | 'tiff_unopened';

/** The refusal for a picture the browser could not decode. */
export function undecodedRefusal(file: Pick<File, 'type' | 'name'>): MediaRefusal {
  const format = partlyOpenedFormat(file);
  if (format === 'HEIC') return 'heic_unopened';
  if (format === 'TIFF') return 'tiff_unopened';
  return fileMimeType(file) === 'image/svg+xml' ? 'svg_unreadable' : 'decode_failed';
}

/** Said of a HEIC or TIFF file this browser cannot open. */
export function unopenedFormatMessage(format: PartlyOpenedFormat): string {
  return uiFormat`${format} files can\u2019t be opened here. Save as JPEG or PNG and try again.`;
}

/** The message for a refusal. */
export function mediaRefusalMessage(reason: MediaRefusal, video: boolean): string {
  switch (reason) {
    case 'heic_unopened':
      return unopenedFormatMessage('HEIC');
    case 'tiff_unopened':
      return unopenedFormatMessage('TIFF');
    case 'unsupported_type':
      return video ? uiText('Only .mp4, .mov and .webm videos can be added. Convert it to .mp4 (H.264) first.') : uiText('The board takes PNG, JPEG, GIF, WebP, SVG, AVIF and BMP pictures.');
    case 'too_large':
      return video ? uiFormat`Videos over ${videoLimitMegabytes()} MB can\u2019t be added. Trim or compress this one first.` : uiText('That picture is too large.');
    case 'old_quicktime':
      return uiText('This .mov is in an older QuickTime format that can\u2019t be added. Convert it to .mp4 (H.264) first.');
    case 'unplayable':
      return uiText('This browser can\u2019t play that video, so it wasn\u2019t added. Try an H.264 .mp4.');
    case 'unavailable':
      return video ? uiText('Uploads aren\u2019t available in this view, so videos can\u2019t be added.') : uiText('Uploads aren\u2019t available in this view.');
    case 'decode_failed':
      return uiText('This file couldn\u2019t be read as an image. Try another file.');
    case 'svg_unreadable':
      return uiText('This SVG couldn\u2019t be read as an image. Try a PNG or JPEG instead.');
    case 'svg_timeout':
      return uiText('Reading this SVG took too long. Try a PNG or JPEG instead.');
    case 'add_failed':
      return video ? uiText('Couldn\u2019t add the video.') : uiText('Couldn\u2019t add the image.');
    case 'upload_failed':
      return video ? uiText('The video couldn\u2019t be uploaded. Try again in a moment.') : uiText('The picture couldn\u2019t be uploaded. Try again in a moment.');
  }
}

/** The video size limit in whole megabytes, as messages give it. */
function videoLimitMegabytes(): number {
  return Math.round(videoLimit() / 1024 / 1024);
}

/** The message for a refusal of a picture or video meant to replace another. */
export function mediaReplaceRefusalMessage(reason: MediaRefusal, video: boolean): string {
  if (!video) return mediaRefusalMessage(reason, false);
  switch (reason) {
    case 'unsupported_type':
      return uiText('Only .mp4, .mov and .webm videos can be used. Convert it to .mp4 (H.264) first.');
    case 'old_quicktime':
      return uiText('This .mov is in an older QuickTime format that can\u2019t be used. Convert it to .mp4 (H.264) first.');
    case 'too_large':
      return uiFormat`Videos over ${videoLimitMegabytes()} MB can\u2019t be used. Trim or compress this one first.`;
    case 'unplayable':
      return uiText('This browser can\u2019t play that video, so the video wasn\u2019t replaced. Try an H.264 .mp4.');
    case 'unavailable':
      return uiText('Uploads aren\u2019t available in this view, so the video can\u2019t be replaced.');
    default:
      return mediaRefusalMessage(reason, true);
  }
}

/** The video files a file picker offers. */
export const VIDEO_FILE_ACCEPT = 'video/mp4,video/webm,video/quicktime';

/** What replacing a picture or video says and offers. */
export const REPLACE_MEDIA_MESSAGES = {
  button: (video: boolean): string => (video ? uiText('Replace video') : uiText('Replace image')),
  done: (video: boolean): string => (video ? uiText('Video replaced') : uiText('Image replaced')),
  wrongKind: (video: boolean): string => (video ? uiText('Pick a video file to replace a video.') : uiText('Pick an image file to replace an image.')),
} as const;

/* -------------------------------------------------------------------------- */
/* Uploads that miss                                                          */
/* -------------------------------------------------------------------------- */

/**
 * How an upload missed: there are no uploads here; the host turned this
 * viewer away (no permission, a removed artifact); the host refused this
 * file (too large, a shape it does not take); or it failed in a way that may
 * pass (the network, a busy host).
 */
export type UploadMiss = 'no_uploads' | 'turned_away' | 'file_refused' | 'failed';

/** The {@link UploadMiss} an upload's rejection stands for. */
export function uploadMissOf(error: unknown): UploadMiss {
  if (isArtifactError(error, 'not_granted') || isArtifactError(error, 'not_writer') || isArtifactError(error, 'not_found')) return 'turned_away';
  if (isArtifactError(error, 'invalid')) return 'file_refused';
  return 'failed';
}

/** Whether trying the same upload again cannot help. */
export function uploadMissLasts(miss: UploadMiss): boolean {
  return miss !== 'failed';
}

/** Why a picture went into the board as a small inline copy instead of an upload. */
export type InlineCopyReason = 'no_uploads' | 'gif_too_large' | 'not_as_is' | 'upload_failed';

/** The {@link InlineCopyReason} of an upload that missed. */
export function inlineCopyReasonOf(miss: UploadMiss): InlineCopyReason {
  if (miss === 'no_uploads' || miss === 'turned_away') return 'no_uploads';
  return miss === 'file_refused' ? 'not_as_is' : 'upload_failed';
}

/** What was kept as an inline copy: a picture, or the cover image of a video. */
export type InlineCopyOf = 'image' | 'cover';

/** Said when a picture was kept as an inline copy. */
export function inlineCopyMessage(reason: InlineCopyReason, of: InlineCopyOf): string {
  const what = of === 'image' ? uiText('the image') : uiText('the video\u2019s cover image');
  switch (reason) {
    case 'no_uploads':
      return uiFormat`Stored a compressed copy of ${what} (uploads aren\u2019t available in this view).`;
    case 'gif_too_large':
      return uiText('GIFs over 2 MB are added as still images.');
    case 'not_as_is':
      return uiText('Stored a compressed copy of the image (this file type or size can\u2019t be uploaded as-is).');
    case 'upload_failed':
      return uiFormat`Stored a compressed copy of ${what} (the upload didn\u2019t go through).`;
  }
}

/**
 * Whether to say `reason` now, noting it in `said`: each reason once per
 * add, the one about uploads being unavailable once per visit (see
 * {@link forgetInlineCopyNotes}).
 */
export function noteInlineCopy(said: Set<InlineCopyReason>, reason: InlineCopyReason): boolean {
  if (said.has(reason)) return false;
  said.add(reason);
  return true;
}

/** Starts a new add: forgets the reasons said, except that uploads are unavailable. */
export function forgetInlineCopyNotes(said: Set<InlineCopyReason>): void {
  for (const reason of [...said]) if (reason !== 'no_uploads') said.delete(reason);
}

/* -------------------------------------------------------------------------- */
/* Pictures                                                                   */
/* -------------------------------------------------------------------------- */

/** Pixel size of a picture. */
export interface PixelSize {
  w: number;
  h: number;
}

/** Reading an SVG gives up after this long (ms). */
export const SVG_READ_MS = 20_000;

/** Thrown when an SVG takes longer than {@link SVG_READ_MS} to read. */
export class SvgReadTimeout extends Error {}

/** Decodes `image`, giving up with {@link SvgReadTimeout} after `ms`. */
function decodeWithin(image: HTMLImageElement, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new SvgReadTimeout('Reading the SVG took too long.')), ms);
    image.decode().then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Decodes a picture (SVG through an `<img>`, which also works where `createImageBitmap` refuses SVG). */
async function decodeImage(blob: Blob): Promise<ImageBitmap | HTMLImageElement> {
  const svg = fileMimeType(blob as File) === 'image/svg+xml';
  if (!svg) {
    try {
      return await createImageBitmap(blob);
    } catch {
      // Fall through to <img>, which decodes more formats in some browsers.
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.decoding = 'async';
    image.src = url;
    if (svg) await decodeWithin(image, SVG_READ_MS);
    else await image.decode();
    if (image.naturalWidth === 0 || image.naturalHeight === 0) {
      // An SVG without a size: draw it at a reasonable default.
      image.width = 800;
      image.height = 600;
    }
    return image;
  } finally {
    // The decoded image stays drawable after the URL is gone.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

function sourceSize(source: ImageBitmap | HTMLImageElement): PixelSize {
  return source instanceof HTMLImageElement ? { w: source.naturalWidth || source.width, h: source.naturalHeight || source.height } : { w: source.width, h: source.height };
}

function closeSource(source: ImageBitmap | HTMLImageElement): void {
  if (!(source instanceof HTMLImageElement)) source.close();
}

/** Pixel size of a picture file, `'svg_timeout'` when an SVG took too long to read, or `undefined` when it cannot be decoded. */
export async function measureImage(blob: Blob): Promise<PixelSize | 'svg_timeout' | undefined> {
  try {
    const source = await decodeImage(blob);
    const size = sourceSize(source);
    closeSource(source);
    return size.w > 0 && size.h > 0 ? size : undefined;
  } catch (error) {
    return error instanceof SvgReadTimeout ? 'svg_timeout' : undefined;
  }
}

/** Pixel size of a picture file, or `undefined` when it cannot be decoded. */
export async function imagePixelSize(blob: Blob): Promise<PixelSize | undefined> {
  const size = await measureImage(blob);
  return size === 'svg_timeout' ? undefined : size;
}

/** Draws a picture at most `maxEdge` pixels on its longest side. */
function drawWithin(source: ImageBitmap | HTMLImageElement | HTMLVideoElement, size: PixelSize, maxEdge: number): HTMLCanvasElement {
  const canvas = drawScaled(source, size.w, size.h, edgeScale(size.w, size.h, maxEdge), { smoothing: 'high' });
  if (!canvas) throw new Error('No 2D canvas.');
  return canvas;
}

/** True when any pixel is not fully opaque (such pictures keep transparency as WebP/PNG). */
function hasTransparency(canvas: HTMLCanvasElement): boolean {
  const context = canvas.getContext('2d');
  if (!context) return false;
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let index = 3; index < data.length; index += 4) if (data[index]! < 255) return true;
  return false;
}

/** Encodes a canvas, WebP first (smallest), then JPEG or PNG as the browser allows. */
async function encodeCanvas(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  const encoded = await encodePreferringWebp(canvas, quality, () => (hasTransparency(canvas) ? 'image/png' : 'image/jpeg'));
  if (!encoded) throw new Error('Could not encode the picture.');
  return encoded;
}

/**
 * The longest edge a stored picture of `size` keeps: `edge`, or for a long
 * or wide picture more, so it keeps as many pixels as a squarer one would
 * (at most {@link MAX_WIDENED_EDGE}).
 */
export function storedImageEdge(size: PixelSize, edge = MAX_STORED_IMAGE_EDGE): number {
  const keptArea = STORED_AREA_SHARE * edge * edge;
  const widened = Math.floor(Math.max(size.w, size.h) * Math.sqrt(keptArea / (size.w * size.h)));
  return Math.max(edge, Math.min(MAX_WIDENED_EDGE, widened));
}

/**
 * Shrinks a picture until it is under `maxBytes` and `maxEdge` (widened
 * for long and wide pictures with `widen`, see {@link storedImageEdge}):
 * each try draws it smaller (×0.7) until the edge reaches {@link MIN_EDGE}.
 */
export async function downsampleImage(blob: Blob, options: { maxEdge: number; maxBytes: number; widen?: boolean }): Promise<Blob> {
  const source = await decodeImage(blob);
  try {
    const size = sourceSize(source);
    let edge = Math.min(options.widen === true ? storedImageEdge(size, options.maxEdge) : options.maxEdge, Math.max(size.w, size.h));
    for (;;) {
      const encoded = await encodeCanvas(drawWithin(source, size, edge), 0.86);
      if (encoded.size <= options.maxBytes || edge <= MIN_EDGE) {
        if (encoded.size > options.maxBytes) throw new Error('The picture is too large even when shrunk.');
        return encoded;
      }
      edge = Math.max(MIN_EDGE, Math.floor(edge * SHRINK_RATIO));
    }
  } finally {
    closeSource(source);
  }
}

/** A small inline picture (`data:image/…;base64`) for boards without uploads. */
export async function inlineImageDataUrl(blob: Blob): Promise<string> {
  const small = await downsampleImage(blob, { maxEdge: INLINE_START_EDGE, maxBytes: MAX_INLINE_IMAGE_BYTES });
  return blobToDataUrl(small, () => new Error('Could not read the file.'));
}

/** The stored limits a picture is shrunk to. */
const STORED_LIMITS = { maxEdge: MAX_STORED_IMAGE_EDGE, maxBytes: MAX_STORED_IMAGE_BYTES, widen: true } as const;

/**
 * The picture to upload: GIFs as they are (so they keep moving), SVG, AVIF,
 * BMP, HEIC and TIFF re-encoded, and anything over the stored limits shrunk.
 */
export async function prepareImageUpload(file: Blob): Promise<Blob> {
  const type = fileMimeType(file as File);
  if (type === 'image/gif' && file.size <= MAX_IMAGE_UPLOAD_BYTES) return withoutLocation(file);
  if (TRANSCODED_IMAGE_TYPES.includes(type) || declaresPartlyOpened(file.type)) return downsampleImage(file, STORED_LIMITS);
  const size = await imagePixelSize(file);
  if (type !== 'image/gif' && file.size <= MAX_STORED_IMAGE_BYTES && size !== undefined && Math.max(size.w, size.h) <= storedImageEdge(size)) {
    return withoutLocation(file).catch(() => downsampleImage(file, STORED_LIMITS));
  }
  return downsampleImage(file, STORED_LIMITS);
}

/* -------------------------------------------------------------------------- */
/* Videos                                                                     */
/* -------------------------------------------------------------------------- */

/** How long to wait for a video to load its first frame. */
const VIDEO_PROBE_MS = 8000;

/** The video type, or a refusal (old QuickTime files are not MP4 inside). */
async function videoContainerType(file: File): Promise<string | MediaRefusal> {
  const type = fileMimeType(file);
  if (type !== QUICKTIME) return VIDEO_MIME_TYPES.includes(type) ? type : 'unsupported_type';
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  return bytes.length === 12 && String.fromCharCode(...bytes.subarray(4, 8)) === 'ftyp' ? 'video/mp4' : 'old_quicktime';
}

/** A probed video: its size, its type and its first frame as a picture. */
export interface VideoProbe {
  size: PixelSize;
  type: string;
  poster: Blob;
}

/** Loads a video file and grabs its first frame; a refusal when it cannot play here. */
export async function probeVideo(file: File): Promise<VideoProbe | MediaRefusal> {
  const type = await videoContainerType(file);
  if (!type.includes('/')) return type as MediaRefusal;
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  try {
    const ready = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), VIDEO_PROBE_MS);
      video.addEventListener('loadeddata', () => {
        clearTimeout(timer);
        resolve(true);
      }, { once: true });
      video.addEventListener('error', () => {
        clearTimeout(timer);
        resolve(false);
      }, { once: true });
      video.src = url;
    });
    if (!ready || video.videoWidth === 0 || video.videoHeight === 0) return 'unplayable';
    const size = { w: video.videoWidth, h: video.videoHeight };
    const poster = await encodeCanvas(drawWithin(video, size, 1280), 0.8);
    return { size, type, poster };
  } catch {
    return 'unplayable';
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

/** The file with its type filled in (dropped files sometimes have none). */
export function withMimeType(file: File, type = fileMimeType(file)): File {
  return file.type === type ? file : new File([file], file.name, { type });
}
