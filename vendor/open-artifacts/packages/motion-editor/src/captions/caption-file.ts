/** Reading an SRT or VTT file the person picks, for a scene's captions or a video being added. */

import { MAX_CAPTION_FILE_BYTES, decodeCaptionFile, parseCaptionFile, type CaptionCueRead } from '@openartifactsai/motion-core';

/** The file's captions, or none when it is too large or has none this page reads. */
export async function readCaptionFile(file: Blob): Promise<CaptionCueRead[]> {
  if (file.size > MAX_CAPTION_FILE_BYTES) return [];
  const bytes = await file.arrayBuffer().catch(() => null);
  return bytes === null ? [] : parseCaptionFile(decodeCaptionFile(new Uint8Array(bytes), typeof navigator === 'undefined' ? [] : (navigator.languages ?? [navigator.language])));
}
