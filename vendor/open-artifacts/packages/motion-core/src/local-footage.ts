import { isPlainObject, isFiniteNumber } from './json.ts';
import { BLOB_REFERENCE_PATTERN, LOCAL_VIDEO_REF_PATTERN } from './names.ts';
import type { FilmAsset } from './documents.ts';
import type { ClipSoundUse } from './clip-sound.ts';
import { playSeconds } from './units.ts';

/** A shared, shortened rendition starts at this time in the original file. */
export interface FootagePreview {
  ref: string;
  at: number;
  dur: number;
  end?: true;
  muted?: true;
}
export interface LocalVideo {
  bytes: number;
  copies?: boolean;
  stopped?: number;
  preview?: FootagePreview;
}
export function localVideo(ref: string, data: unknown): LocalVideo | null {
  const match = LOCAL_VIDEO_REF_PATTERN.exec(ref);
  if (
    !match ||
    !isPlainObject(data) ||
    typeof data.bytes !== 'number' ||
    !Number.isSafeInteger(data.bytes) ||
    data.bytes <= 0 ||
    String(data.bytes) !== match[1]
  )
    return null;
  const out: LocalVideo = { bytes: data.bytes };
  if (typeof data.copies === 'boolean') out.copies = data.copies;
  if (data.copies === false && typeof data.stopped === 'number' && Number.isSafeInteger(data.stopped)) out.stopped = data.stopped;
  const thumb = data.preview;
  if (isPlainObject(thumb) && typeof thumb.ref === 'string') {
    const url = thumb.ref.replace(/^\//, '');
    const interval = fileInterval(thumb);
    if (BLOB_REFERENCE_PATTERN.test(url) && interval) {
      out.preview = {
        ref: url,
        ...interval,
        ...(thumb.end === true ? { end: true } : {}),
        ...(thumb.muted === true ? { muted: true } : {}),
      };
    }
  }
  return out;
}

export type FileInterval = { at: number; dur: number };

/** A portable copy carries a range in the original movie's clock, never a path or file handle. */
export function fileInterval(data: unknown): FileInterval | null {
  if (!isPlainObject(data)) return null;
  const { at, dur } = data;
  if (!isFiniteNumber(at) || at < 0 || at > 1e7 || !isFiniteNumber(dur) || dur < 0.001 || dur > 300) return null;
  return { at, dur };
}

/** A source import stores the excerpt as its own asset. It needs no link to the original device. */
export function sharedCopy(asset: FilmAsset): FootagePreview | undefined {
  if (asset.excerpt) return { ...asset.excerpt, ref: asset.ref };
  return asset.local?.copies === false ? undefined : asset.local?.preview;
}

export function previewCovers(preview: FootagePreview | undefined, interval: FileInterval): boolean {
  if (!preview || !Number.isFinite(interval.at + interval.dur) || interval.dur <= 0 || interval.at < preview.at - 0.04) return false;
  // A copy cut at the end of the source can omit at most the trailing half second of padding.
  return preview.at + preview.dur >= interval.at + interval.dur - (preview.end ? 0.54 : 0.04);
}

/** Convert source seconds to the smaller copy's clock. Keep gaps silent and preserve the play clock. */
export function soundInPreview(use: ClipSoundUse, preview: FileInterval): ClipSoundUse | null {
  if (!(use.rate > 0)) return null;
  const start = Math.max(preview.at, use.second);
  const end = Math.min(preview.at + preview.dur, use.second + use.dur * use.rate);
  if (end <= start) return null;
  return {
    ...use,
    second: start - preview.at,
    at: playSeconds(use.at + (start - use.second) / use.rate),
    dur: (end - start) / use.rate,
    loop: use.loop && preview.at === 0,
  };
}
