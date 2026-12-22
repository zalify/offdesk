import { uiFormat, uiText } from '../i18n/locale.ts';

/**
 * What the editor says when a picture or a clip can't go in as it is, and
 * the checks behind it that need only the file.
 */

/** Why a clip was refused. */
export type ClipRefusal = 'unsupported_type' | 'old_quicktime' | 'too_large' | 'unplayable' | 'probe_timeout' | 'quota' | 'unavailable' | 'failed';

/** What a refused clip says: while adding one, or while replacing one. */
export function clipRefusalWords(reason: ClipRefusal, replacing: boolean, limitMb: number): string {
  switch (reason) {
    case 'unsupported_type':
      return replacing ? uiText('Only .mp4, .mov and .webm videos can be used. Convert it to .mp4 (H.264) first.') : uiText('Only .mp4, .mov and .webm videos can be added. Convert it to .mp4 (H.264) first.');
    case 'old_quicktime':
      return replacing
        ? uiText('This .mov is in an older QuickTime format that can\u2019t be used. Convert it to .mp4 (H.264) first.')
        : uiText('This .mov is in an older QuickTime format that can\u2019t be added. Convert it to .mp4 (H.264) first.');
    case 'too_large':
      return replacing ? uiFormat`Videos over ${limitMb} MB can\u2019t be used. Trim or compress this one first.` : uiFormat`Videos over ${limitMb} MB can\u2019t be added. Trim or compress this one first.`;
    case 'unplayable':
      return replacing ? uiText('This browser can\u2019t play that video, so the video wasn\u2019t replaced. Try an H.264 .mp4.') : uiText('This browser can\u2019t play that video, so it wasn\u2019t added. Try an H.264 .mp4.');
    case 'probe_timeout':
      return uiText('Couldn\u2019t read that video. Try again.');
    case 'quota':
      return replacing ? uiText('No more files can be uploaded here right now (storage may be full).') : uiText('No more uploads can be added here right now (storage may be full).');
    case 'unavailable':
      return replacing ? uiText('Uploads aren\u2019t available in this view, so the video can\u2019t be replaced.') : uiText('Uploads aren\u2019t available in this view, so videos can\u2019t be added.');
    case 'failed':
      return uiText('The video couldn\u2019t be uploaded. Try again in a moment.');
  }
}

/** The title of a refusal toast. */
export function couldNotAdd(video: boolean): string {
  return video ? uiText('Couldn\u2019t add the video.') : uiText('Couldn\u2019t add the image.');
}

/** The extensions a clip may have. */
const CLIP_NAME = /\.(mp4|m4v|mov|webm)$/i;
const CLIP_TYPE = /^video\/(mp4|quicktime|webm)$/i;

/** True when the file is a clip of a kind the deck takes (by type, else by name). */
export function isClipKind(file: { type: string; name: string }): boolean {
  return file.type ? CLIP_TYPE.test(file.type) || (file.type === 'application/octet-stream' && CLIP_NAME.test(file.name)) : CLIP_NAME.test(file.name);
}

/** True for a QuickTime movie, whose header says whether it is one browsers play. */
export function isQuickTime(file: { type: string; name: string }): boolean {
  return /^video\/quicktime$/i.test(file.type) || /\.mov$/i.test(file.name);
}

/**
 * True when the first bytes of a QuickTime movie are an `ftyp` box: the
 * kind browsers play. Older movies start with another atom.
 */
export function playableQuickTimeHeader(head: Uint8Array): boolean {
  return head.length >= 8 && String.fromCharCode(...head.subarray(4, 8)) === 'ftyp';
}

/** A photo format browsers often can't open, by type or name: HEIC or TIFF. */
export function patchyPhotoFormat(file: { type: string; name?: string }): 'HEIC' | 'TIFF' | undefined {
  const type = file.type.toLowerCase();
  const name = (file.name ?? '').toLowerCase();
  const ending = name.slice(name.lastIndexOf('.') + 1);
  if (type.startsWith('image/heic') || type.startsWith('image/heif') || (name.includes('.') && (ending === 'heic' || ending === 'heif'))) return 'HEIC';
  return type.startsWith('image/tiff') || (name.includes('.') && (ending === 'tif' || ending === 'tiff')) ? 'TIFF' : undefined;
}

/** What a photo the browser couldn't open says, for HEIC and TIFF. */
export function unopenedPhotoWords(format: 'HEIC' | 'TIFF'): string {
  return uiFormat`${format} files can\u2019t be opened here. Save as JPEG or PNG and try again.`;
}

/** The largest animated GIF kept moving; a larger one goes in as a still. */
export const GIF_MAX_BYTES = 2 * 1024 * 1024;

export const GIF_STILL = uiText('GIFs over 2 MB are added as still pictures.');
export const COMPRESSED_COPY = uiText('Stored a compressed copy of the image (this file type or size can\u2019t be uploaded as-is).');
export const STILL_UPLOADING = uiText('Still uploading the last file.');
export const PICK_IMAGE = uiText('Pick an image file here. To add a video, choose Video in the toolbar or drop it onto the slide.');
export const PICK_IMAGE_FOR_VIDEO = uiText('Pick an image file here. To replace the video, use Video in Properties.');
export const PICK_VIDEO = uiText('Pick a video file here. To set a cover image, use Cover image in Properties.');
export const CROP_LOST = uiText('The picture changed while you were cropping, so the crop was not kept.');

/** Picture types uploaded as they are; others the browser can open are stored as a compressed copy. */
export const KEPT_IMAGE_TYPES = /^image\/(png|jpeg|gif|webp|svg\+xml)$/i;
