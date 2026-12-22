import { staticSvgSize } from './visual-svg.ts';

export const BLOB_REF = /^blob\/[A-Za-z0-9_-]{1,64}$/;
export const BLOB_ID = /^[0-9a-f]{32}$/;

export const blobRef = (id: string) => `blob/${id}`;

export interface PictureCrop {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function validPictureCrop(value: unknown): value is PictureCrop {
  if (!value || typeof value !== 'object') return false;
  const { x, y, w, h } = value as PictureCrop;
  return [x, y, w, h].every(Number.isFinite) && x >= 0 && y >= 0 && w >= 0.01 && h >= 0.01 && x + w <= 1.0000001 && y + h <= 1.0000001;
}

export function validPictureSize(value: unknown): value is { w: number; h: number } {
  if (!value || typeof value !== 'object') return false;
  const { w, h } = value as { w: number; h: number };
  return [w, h].every(side => Number.isSafeInteger(side) && side > 0 && side <= 100_000);
}

export interface ImageInfo {
  mime: string;
  width?: number;
  height?: number;
}

const latin1 = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

/** The picture's kind and size in pixels, read from its own header; null when it is not a supported image. */
export function imageInfo(bytes: Uint8Array): ImageInfo | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 24 && latin1(bytes, 0, 8) === '\x89PNG\r\n\x1a\n') return { mime: 'image/png', width: view.getUint32(16), height: view.getUint32(20) };
  const gif = bytes.length >= 10 ? latin1(bytes, 0, 6) : '';
  if (gif === 'GIF87a' || gif === 'GIF89a') return { mime: 'image/gif', width: view.getUint16(6, true), height: view.getUint16(8, true) };
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) return { mime: 'image/jpeg', ...jpegSize(bytes, view) };
  if (bytes.length >= 16 && latin1(bytes, 0, 4) === 'RIFF' && latin1(bytes, 8, 12) === 'WEBP') return { mime: 'image/webp', ...webpSize(bytes, view) };
  if (bytes.length <= 262144 && bytes.subarray(0, 256).includes(60)) {
    const size = staticSvgSize(new TextDecoder().decode(bytes));
    if (size) return { mime: 'image/svg+xml', ...size };
  }
  return null;
}

function jpegSize(bytes: Uint8Array, view: DataView): { width?: number; height?: number } {
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) {
      at++;
      continue;
    }
    const marker = bytes[at + 1]!;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { height: view.getUint16(at + 5), width: view.getUint16(at + 7) };
    at += 2 + view.getUint16(at + 2);
  }
  return {};
}

const uint24le = (view: DataView, at: number) => view.getUint8(at) | (view.getUint8(at + 1) << 8) | (view.getUint8(at + 2) << 16);

function webpSize(bytes: Uint8Array, view: DataView): { width?: number; height?: number } {
  const chunk = latin1(bytes, 12, 16);
  if (chunk === 'VP8X' && bytes.length >= 30) return { width: 1 + uint24le(view, 24), height: 1 + uint24le(view, 27) };
  if (chunk === 'VP8 ' && bytes.length >= 30) return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
  if (chunk === 'VP8L' && bytes.length >= 25) {
    const bits = view.getUint32(21, true);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return {};
}

/** `ftyp` brands of sound and of still pictures (HEIF, AVIF), which share the MP4 box layout but are not videos. */
const NOT_VIDEO_BRANDS: ReadonlySet<string> = new Set([
  ...['M4A', 'M4B', 'M4P'].map(brand => `${brand} `),
  ...'heic heix heim heis hevc hevx hevm hevs mif1 mif2 msf1 miaf avif avis'.split(' '),
]);

/** `video/mp4` or `video/webm` when the bytes start like one; null for anything else. */
export function videoType(bytes: Uint8Array): string | null {
  if (bytes.length >= 12 && latin1(bytes, 4, 8) === 'ftyp') return NOT_VIDEO_BRANDS.has(latin1(bytes, 8, 12)) ? null : 'video/mp4';
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'video/webm';
  return null;
}

/** The stored file's type: a picture's, a video's, or null when it is neither. */
export const mediaType = (bytes: Uint8Array): string | null => imageInfo(bytes)?.mime ?? videoType(bytes);

/** Whether a `media` atom's `mime` names a video. */
export const isVideoMime = (mime: unknown): boolean => typeof mime === 'string' && /^video\//i.test(mime.trim());
